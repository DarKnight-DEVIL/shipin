#!/usr/bin/env node
/**
 * Post-build patch: give protobufjs a workerd-safe codegen implementation.
 *
 * Why this exists: `@google-cloud/firestore` pulls in `@grpc/proto-loader`
 * (through google-gax's eager top-level require), and protobufjs builds its
 * message constructors plus its `$encode` / `$decode` / `$verify` /
 * `$fromObject` / `$toObject` methods through `@protobufjs/codegen`, which
 * compiles generated source with `Function(...)` — dynamic code generation
 * workerd forbids (`EvalError: Code generation from strings disallowed`).
 * The REST transport needs `fromObject`/`toObject` (`fallbackRest.js`
 * encodeRequest/decodeResponse), and `Type.prototype.setup()` generates all
 * five methods together, so the very first Firestore read dies inside the
 * encoder. gax's REST stub swallows that throw and returns a no-op
 * canceller, which then crashes gax's stream wrapper with the misleading
 * `TypeError: stream2.on is not a function`. Upstream confirms the adapter
 * cannot fix it (opennextjs/opennextjs-cloudflare#1301).
 *
 * What this does:
 *  1. Build-time AOT — the patcher runs the same module-init and stub-creation
 *     sequence the worker runs (firebase-admin Firestore with `preferRest`
 *     against a closed local port, so nothing leaves the machine), captures
 *     every `(scopeParams, source)` pair protobufjs asks codegen to compile,
 *     walks every loaded root and forces setup on every message type, then
 *     emits the generated functions as REAL source in `__shipin-aot.js`
 *     (see emit-protobuf-runtime.mjs). No eval ships in the worker.
 *  2. Build-time verification — every emitted factory is compiled and
 *     differentially checked against the real codegen output on empty inputs
 *     before anything is written; a mismatch fails the build.
 *  3. Runtime rewrite — both `@protobufjs/codegen` finish forms are replaced
 *     with `__shipinCodegen(source, scopeNames, scopeValues)`, which looks the
 *     source up in the AOT map and otherwise falls back to a strict reader
 *     that only understands protobufjs's constructor template and throws
 *     loudly on anything else. A missing AOT entry is a build bug, never a
 *     silent wrong answer.
 *
 * Scope of safety: the Workers deployment sets `preferRest: true`
 * (lib/firebaseAdmin.ts createAdminDb), so binary encode/decode paths are
 * not exercised by the app; they are AOT-compiled anyway so `setup()` cannot
 * fail. The AOT covers the roots loaded by the Firestore stack; a runtime
 * miss throws with the offending source head so coverage can be extended.
 * If the deployment ever returns to gRPC (raw sockets, impossible on
 * workerd today), revisit this patch.
 *
 * Run after `npm run cf:build`, before `wrangler deploy`.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { generateKeyPairSync } from "node:crypto";
import {
  buildAotAssignments,
  RUNTIME_HELPER_SOURCE,
} from "./emit-protobuf-runtime.mjs";

const TARGETS = [
  ".open-next/server-functions/default/apps/web/handler.mjs",
  ".open-next/middleware/handler.mjs",
  ".open-next/server-functions/default/node_modules/@protobufjs/codegen/index.js",
  ".open-next/middleware/node_modules/@protobufjs/codegen/index.js",
].map((p) => path.join(process.cwd(), p));

const GUARD = "SHIPIN_PROTOBUF_NO_EVAL";

/**
 * Response decoding at gax's REST call sites. The transport's HTTP layer
 * (gaxios, responseType:'stream') delivers gzip-compressed bodies under
 * workerd — no content-encoding header to detect them by, and Node-stream
 * (PassThrough) bodies that Web Response APIs do not cover. So:
 *  - the streaming site's `stream.pipeline(body, parser, cb)` is replaced
 *    with `__shipinFeedParser(response, parser, cb)`: pipeline is broken
 *    under workerd when errors propagate (it assigns the IncomingMessage's
 *    getter-only .socket during cleanup), and the gzip bytes reach gax's
 *    StreamArrayParser raw ("must start with a '[' ... starts with 0x1f").
 *    The feeder collects the bytes, gunzips via magic bytes, and drives the
 *    parser directly with write/end.
 *  - the unary site's `response.arrayBuffer()` is replaced with
 *    `__shipinDecodeBuffer(response)`: same collect + magic-byte gunzip,
 *    returning an ArrayBuffer for gax's decodeResponse.
 */
const RESPONSE_PATCHES = [
  {
    pattern: /\(0,stream_1\.pipeline\)\(response\.body,streamArrayParser,/g,
    replacement: "__shipinFeedParser(response,streamArrayParser,",
  },
  {
    pattern:
      /Promise\.all\(\[Promise\.resolve\(response\.ok\),response\.arrayBuffer\(\)\]\)/g,
    replacement:
      "Promise.all([Promise.resolve(response.ok),__shipinDecodeBuffer(response)])",
  },
];

/**
 * The two codegen finish forms. The scoped form's parameter array carries the
 * generated source as its LAST element, and the scope names in front; both
 * are forwarded so the AOT factory can bind the generated function's free
 * variables ($util, Writer, types, ...) without eval.
 */
const REPLACEMENTS = [
  {
    pattern:
      /return Function\.apply\(null,\s*([\w$]+)\)\.apply\(null,\s*([\w$]+)\);?/g,
    replacement:
      "return __shipinCodegen($1[$1.length-1], $1.slice(0, $1.length-1), $2); /* " +
      GUARD +
      " */",
  },
  {
    // Minifiers merge the scopeParams[source]=source assignment into a comma
    // expression: `...,Function.apply(null,X).apply(null,Y)` — seen in the
    // pre-built handler bundle. Same semantics, different anchor.
    pattern: /,Function\.apply\(null,\s*([\w$]+)\)\.apply\(null,\s*([\w$]+)\)/g,
    replacement:
      ",__shipinCodegen($1[$1.length-1], $1.slice(0, $1.length-1), $2) /* " +
      GUARD +
      " */",
  },
  {
    pattern: /return Function\(\s*([\w$]+)\s*\)\(\);?/g,
    replacement: `return __shipinCodegen($1); /* ${GUARD} */`,
  },
];

/**
 * Runs the Firestore REST stack in Node with a capturing codegen module and
 * returns every (scopeParams, source, compiledFn) triplet protobufjs asks
 * codegen to compile. Emulator host on a closed port: the stub is created and
 * the request encoder runs, then the fetch fails instantly — nothing leaves
 * the machine and no credentials are contacted (a throwaway in-memory RSA
 * key satisfies GoogleAuth's constructor).
 */
async function generateAotUnits(requireFromWeb) {
  process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:1";

  const codegenPath = requireFromWeb.resolve("@protobufjs/codegen");
  const orig = readFileSync(codegenPath, "utf8");
  const captured = [];
  // setup() runs on the Type instance, and the generated fromObject/toObject
  // bodies read `this.ctor` — record which Type each unit belongs to so the
  // differential check can invoke both sides the way protobufjs does.
  let currentType = null;
  globalThis.__shipinCapture = (params, source, fn, values) => {
    captured.push({ params, source, fn, values, type: currentType });
  };
  const captureSrc = orig
    .replace(
      /return Function\.apply\(null,\s*([\w$]+)\)\.apply\(null,\s*([\w$]+)\);/,
      `var __f = Function.apply(null, $1).apply(null, $2);
       __shipinCapture($1.slice(), $1[$1.length-1], __f, $2);
       return __f;`
    )
    .replace(
      /return Function\(\s*([\w$]+)\s*\)\(\);/,
      `var __f = Function($1)();
       __shipinCapture(null, $1, __f, null);
       return __f;`
    );
  const captureModule = { exports: {} };
  new Function(
    "module",
    "exports",
    "require",
    "var __shipinCapture = globalThis.__shipinCapture;\n" + captureSrc
  )(captureModule, captureModule.exports, requireFromWeb);
  requireFromWeb.cache[codegenPath] = {
    id: codegenPath,
    filename: codegenPath,
    loaded: true,
    exports: captureModule.exports,
  };

  const protobuf = requireFromWeb("protobufjs");
  const origSetup = protobuf.Type.prototype.setup;
  protobuf.Type.prototype.setup = function (...args) {
    currentType = this;
    try {
      return origSetup.apply(this, args);
    } finally {
      currentType = null;
    }
  };
  const roots = new Set();
  // Declared out here so the completeness gate below (which runs after the
  // capture region closes) can see which types walk() actually set up.
  const walkedTypes = [];
  let typeCount = 0;
  const origResolveAll = protobuf.Root.prototype.resolveAll;
  protobuf.Root.prototype.resolveAll = function (...args) {
    roots.add(this);
    return origResolveAll.apply(this, args);
  };
  const origRootFromJSON = protobuf.Root.fromJSON;
  if (origRootFromJSON) {
    protobuf.Root.fromJSON = function (...args) {
      const root = origRootFromJSON.apply(this, args);
      roots.add(root);
      return root;
    };
  }

  try {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const admin = requireFromWeb("firebase-admin");
    const firestore = requireFromWeb("firebase-admin/firestore");
    const app = admin.initializeApp(
      {
        credential: admin.cert({
          projectId: "shipin-aot-warmup",
          clientEmail: "aot@shipin-aot-warmup.iam.gserviceaccount.com",
          privateKey: privateKey
            .export({ type: "pkcs8", format: "pem" })
            .toString(),
        }),
      },
      "shipin-aot-warmup"
    );
    const db = firestore.initializeFirestore(app, { preferRest: true });

    // Each probe fails at the closed port, but protobufjs compiles the
    // request encoders before the fetch, and loading a service's proto file
    // is what puts its message types in a root. Driving only get()/where()
    // left the Write and Listen roots unloaded, so `ReadWrite$encode` and
    // `CompositeFilter$encode` were missing from the shipped AOT map and threw
    // at runtime (expire-quotes 500). One probe per RPC family fixes that.
    const probes = [
      () => db.collection("system").doc("aot").get(),
      () => db.collection("aot").where("f", ">=", 1).limit(1).get(),
      // composite filters (_and / _or) live in their own message shape
      () =>
        db
          .collection("aot")
          .where("a", "==", 1)
          .where("b", "==", 2)
          .limit(1)
          .get(),
      () =>
        db
          .collection("aot")
          .where(
            firestore.Filter.or(
              firestore.Filter.where("a", "==", 1),
              firestore.Filter.where("b", "==", 2)
            )
          )
          .limit(1)
          .get(),
      // aggregation (count / sum / avg)
      () => db.collection("aot").count().get(),
      // unary Commit with Write[]
      () => db.collection("aot").doc("x").set({ f: 1 }),
      () =>
        db
          .collection("aot")
          .doc("x")
          .set(
            {
              f: 1,
              at: firestore.FieldValue.serverTimestamp(),
              tag: firestore.FieldValue.arrayUnion("a"),
            },
            { merge: true }
          ),
      () => db.collection("aot").doc("x").update({ f: 2 }),
      () => db.batch().set(db.collection("aot").doc("x"), { f: 3 }).commit(),
      // streaming Write -> WriteRequest / ReadWrite
      () =>
        db.runTransaction(async (tx) => {
          await tx.get(db.collection("aot").doc("x"));
          tx.set(db.collection("aot").doc("x"), { f: 4 });
        }),
      // Listen -> ListenRequest / Target
      () => {
        const unsub = db.collection("aot").onSnapshot(
          () => {},
          () => {}
        );
        unsub();
      },
    ];
    // A probe only has to reach the point where protobufjs compiles its
    // encoder/decoder, which happens before the fetch. gax then retries the
    // closed port with backoff, which would hang the build, so each probe is
    // raced against a short timer and abandoned once the codegen has run.
    const abandon = (ms) =>
      new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        if (typeof t.unref === "function") t.unref();
      });
    await Promise.all(
      probes.map((probe) =>
        Promise.race([probe(), abandon(2500)]).catch(() => {
          /* closed port: expected; the encoder and stream setup ran first */
        })
      )
    );
    // Force setup on every type of every loaded root so the AOT covers every
    // message type the runtime could codegen, not just the probe's requests.
    // Runs inside the hooked region: the setup wrapper attributes each
    // captured unit to its Type for the differential check.
    const isType = (o) =>
      o instanceof protobuf.Type ||
      // a second protobufjs copy (nested under a dependency) would fail
      // instanceof while still being a Type; duck-type so nothing is skipped
      (typeof o.setup === "function" && typeof o.fullName === "string");
    const walk = (ns) => {
      for (const nested of ns.nestedArray || []) {
        if (isType(nested)) {
          try {
            void nested.ctor;
            nested.setup();
            walkedTypes.push(nested);
            typeCount++;
          } catch (e) {
            throw new Error(
              `[protobuf-aot] setup failed for ${nested.fullName}: ${e.message}`
            );
          }
        }
        // Recurse into Types as well: protobuf message types nest (e.g.
        // google.firestore.v1.StructuredQuery.Order), and those nested types
        // are only reachable through their parent's nestedArray. Skipping
        // them left `Order$encode` eval-dependent and 500'd every paginated
        // query in production.
        if (nested.nestedArray) walk(nested);
      }
    };
    for (const root of roots) walk(root);
  } finally {
    protobuf.Type.prototype.setup = origSetup;
    protobuf.Root.prototype.resolveAll = origResolveAll;
    if (origRootFromJSON) protobuf.Root.fromJSON = origRootFromJSON;
    delete requireFromWeb.cache[codegenPath];
    delete globalThis.__shipinCapture;
  }

  // Dedup by (scope, source); keep the first compiled fn for verification.
  const byKey = new Map();
  for (const unit of captured) {
    const scopeKey = unit.params ? unit.params.slice(0, -1).join(",") : "";
    const key = scopeKey + "|" + unit.source;
    if (!byKey.has(key)) byKey.set(key, unit);
  }
  const units = [...byKey.values()];
  if (units.length === 0) {
    throw new Error(
      "[protobuf-aot] warmup captured no codegen units — the stack changed shape"
    );
  }

  // Completeness gate. `setup()` compiles an encoder for every Type it is
  // called on, so every walked type must appear in the AOT map. Without this,
  // a type whose proto root was never loaded (or a second protobufjs copy
  // whose codegen module was not hooked) silently ships an eval-dependent
  // encoder and throws on the first real request at runtime — that is how
  // ReadWrite$encode and CompositeFilter$encode reached production.
  const unitNames = new Set(
    units
      .map(
        (u) => (String(u.source).match(/^return function ([\w$]+)\(/) || [])[1]
      )
      .filter(Boolean)
  );
  const missing = walkedTypes
    .map((t) => `${String(t.fullName).split(".").pop()}$encode`)
    .filter((name) => !unitNames.has(name));
  if (missing.length > 0) {
    throw new Error(
      `[protobuf-aot] ${missing.length} walked type(s) produced no $encode unit ` +
        `(the encoder for these would be eval-dependent at runtime): ` +
        missing.slice(0, 8).join(", ") +
        (missing.length > 8 ? ", …" : "")
    );
  }

  return { units, typeCount, rootCount: roots.size };
}

/**
 * Compiles the emitted AOT module and differentially checks every factory
 * against the real codegen output the warmup captured. Empty inputs only:
 * the point is scope binding, not semantics — the shipped bodies ARE
 * protobufjs's own generated code.
 */
function validateAot(aotText, units) {
  // Validate exactly the text that ships: assignments + helper, evaluated
  // together, so a broken combination fails the build rather than the worker.
  const exposed = { exports: {} };
  new Function(
    "module",
    "exports",
    "require",
    aotText +
      "\nmodule.exports.__shipinAot = __shipinAot;\nmodule.exports.__shipinCodegen = __shipinCodegen;\n"
  )(exposed, exposed.exports, createRequire(import.meta.url));
  const map = exposed.exports.__shipinAot;

  const failures = [];
  for (const unit of units) {
    const factory = map[unit.source];
    if (typeof factory !== "function") {
      failures.push({
        head: headOf(unit.source),
        msg: "missing from emitted AOT",
      });
      continue;
    }
    const name =
      (unit.source.match(/^return function ([\w$]+)\(/) || [])[1] || "?";
    const shape = name.includes("$") ? name.split("$").pop() : "ctor";
    try {
      const real = unit.fn;
      const bound = unit.params ? factory.apply(null, unit.values) : factory();
      if (typeof bound !== "function") {
        throw new Error("factory did not return a function");
      }
      if (shape === "ctor") {
        const a = new real({});
        const b = new bound({});
        if (JSON.stringify(Object.keys(a)) !== JSON.stringify(Object.keys(b))) {
          throw new Error("constructor own keys differ");
        }
      } else if (shape === "encode") {
        // proto2 `required` fields (e.g. UninterpretedOption.NamePart) make the
        // empty fixture throw on both sides — that is still a valid equality
        // signal, so compare "same bytes OR same error" rather than assuming
        // every encoder accepts {}.
        const run = (fn) => {
          try {
            return Buffer.from(fn.call(unit.type, {}).finish());
          } catch (e) {
            return `throw:${e && e.message}`;
          }
        };
        const a = run(real);
        const b = run(bound);
        const same = Buffer.isBuffer(a)
          ? Buffer.isBuffer(b) && a.equals(b)
          : String(a) === String(b);
        if (!same) {
          throw new Error(
            `encoded output differs (${Buffer.isBuffer(a) ? `${a.length} bytes` : a} vs ${Buffer.isBuffer(b) ? `${b.length} bytes` : b})`
          );
        }
      } else if (
        shape === "verify" ||
        shape === "fromObject" ||
        shape === "toObject"
      ) {
        // protobufjs invokes these as methods on the Type (the generated
        // bodies read `this.ctor`), so both sides get the same receiver.
        const a = JSON.stringify(real.call(unit.type, {}));
        const b = JSON.stringify(bound.call(unit.type, {}));
        if (a !== b) {
          throw new Error(`output differs: ${a} vs ${b}`);
        }
      }
      // decode: asserted callable only — building a Reader fixture is not
      // worth it here; its scope binding is the same machinery the others
      // verify.
    } catch (e) {
      failures.push({ head: headOf(unit.source), msg: e.message });
    }
  }
  return failures;
}

function headOf(source) {
  return String(source).split("\n")[0].slice(0, 90);
}

function patchTargets(targets, aotText) {
  let total = 0;
  let responsePatchTotal = 0;
  let alreadyPatched = 0;
  const perFile = [];
  for (const file of targets) {
    let patched = readFileSync(file, "utf8");
    if (
      patched.includes("__shipinCodegen") &&
      (patched.includes("__shipinFeedParser") ||
        patched.includes("__shipinDecodeBody"))
    ) {
      alreadyPatched++;
      console.log(`already patched: ${path.relative(process.cwd(), file)}`);
      continue;
    }
    let fileTotal = 0;
    for (const { pattern, replacement } of REPLACEMENTS) {
      const matches = patched.match(pattern);
      if (!matches || matches.length === 0) continue;
      patched = patched.replace(pattern, replacement);
      fileTotal += matches.length;
    }
    for (const { pattern, replacement } of RESPONSE_PATCHES) {
      const matches = patched.match(pattern);
      if (!matches || matches.length === 0) continue;
      patched = patched.replace(pattern, replacement);
      fileTotal += matches.length;
      responsePatchTotal += matches.length;
    }
    if (fileTotal > 0) {
      writeFileSync(file, patched + "\n" + aotText + "\n");
      total += fileTotal;
      perFile.push([path.relative(process.cwd(), file), fileTotal]);
    }
  }
  for (const [file, count] of perFile) {
    console.log(`patched ${count} call site(s) in ${file}`);
  }

  // Completeness check: every eval-carrying finish shape the bundler emits
  // must be gone. A leftover `Function.apply(null,` is the raw EvalError that
  // broke the first deploys — fail the build rather than ship it. Same for
  // the response-decode sites: an unpatched site means the bundler shape
  // changed and gzip bytes would reach gax's parser raw.
  for (const file of targets) {
    const text = readFileSync(file, "utf8");
    const leftover = text.match(/Function\.apply\(null,/g);
    const rawStream = text.match(
      /\(0,stream_1\.pipeline\)\(response\.body,streamArrayParser/g
    );
    const rawUnary = text.match(
      /Promise\.all\(\[Promise\.resolve\(response\.ok\),response\.arrayBuffer\(\)\]/g
    );
    if (rawStream && rawStream.length > 0) {
      console.error(
        `[protobuf-aot] ${rawStream.length} undriven streaming response site(s) remain in ${path.relative(process.cwd(), file)} — the bundler shape changed again.`
      );
      process.exit(1);
    }
    if (rawUnary && rawUnary.length > 0) {
      console.error(
        `[protobuf-aot] ${rawUnary.length} undecoded unary response site(s) remain in ${path.relative(process.cwd(), file)} — the bundler shape changed again.`
      );
      process.exit(1);
    }
    if (leftover && leftover.length > 0) {
      const at = text.indexOf("Function.apply(null,");
      console.error(
        `[protobuf-aot] ${leftover.length} unpatched Function.apply call site(s) remain in ${path.relative(process.cwd(), file)} — an unknown minified variant. Context: ${JSON.stringify(text.slice(Math.max(0, at - 120), at + 80))}`
      );
      process.exit(1);
    }
  }
  if (total === 0 && alreadyPatched === targets.length) {
    console.log(
      "all targets already patched — nothing to do (idempotent re-run)"
    );
    return 0;
  }
  if (total === 0) {
    console.error(
      "No protobufjs codegen call sites matched. The bundler shape probably " +
        "changed — re-inspect the handlers before updating this script. " +
        "Do not deploy an unverified assumption."
    );
    process.exit(1);
  }
  if (responsePatchTotal > 0) {
    console.log(`response decode patched (${responsePatchTotal} site(s))`);
  }
  return total;
}

async function main() {
  const targets = TARGETS.filter(existsSync);
  if (targets.length === 0) {
    console.error("No targets found under .open-next — run cf:build first.");
    process.exit(1);
  }

  const requireFromWeb = createRequire(
    path.join(process.cwd(), "package.json")
  );
  let warmup;
  try {
    warmup = await generateAotUnits(requireFromWeb);
  } catch (e) {
    console.error(
      "AOT warmup failed — the worker would ship without generated protobuf functions:"
    );
    console.error(String(e && e.stack ? e.stack : e));
    process.exit(1);
  }
  console.log(
    `aot warmup: ${warmup.rootCount} root(s), ${warmup.typeCount} type(s), ${warmup.units.length} codegen unit(s)`
  );

  const aotText = buildAotAssignments(warmup.units) + RUNTIME_HELPER_SOURCE;
  const failures = validateAot(aotText, warmup.units);
  if (failures.length > 0) {
    console.error(`AOT verification failed for ${failures.length} unit(s):`);
    for (const f of failures.slice(0, 5)) {
      console.error(`  - ${f.head}\n    ${f.msg}`);
    }
    process.exit(1);
  }
  console.log(
    `aot verified: ${warmup.units.length} unit(s) match real codegen output`
  );

  const total = patchTargets(targets, aotText);
  console.log(
    `codegen patched (${total} call sites). Deploy the patched build.`
  );
}

main();
