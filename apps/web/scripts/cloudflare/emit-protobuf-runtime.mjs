/**
 * Runtime helper + AOT module emission for the workerd-safe protobufjs
 * codegen patch.
 *
 * workerd forbids dynamic code generation (`new Function`), and protobufjs
 * builds its message constructors AND its `$encode` / `$decode` / `$verify` /
 * `$fromObject` / `$toObject` methods through `@protobufjs/codegen`, which
 * compiles generated source with `Function(...)`. See
 * patch-protobufjs-codegen.mjs for the full failure chain.
 *
 * The fix is ahead-of-time compilation at build time: the patcher runs the
 * exact module-init and stub-creation sequence the worker will run, captures
 * every `(scopeParams, source)` pair protobufjs asks codegen to compile, and
 * emits each generated function as REAL source inside a factory that takes
 * the scope values as parameters. At runtime the codegen finish looks the
 * source up and calls the factory — no eval anywhere.
 *
 * The generated source is stored WITH its `return ` prefix, which doubles as
 * the factory body's return statement:
 *
 *   __shipinAot["return function Doc$encode(m,w){...}"] =
 *     function (Writer, types, util) { return function Doc$encode(m,w){...} };
 *
 * Fidelity notes:
 * - Sources are deterministic for a given protobufjs version + descriptor
 *   data, so the runtime lookup by exact source string is stable.
 * - The AOT is inlined into every patched copy and anchored to
 *   `globalThis.__shipinProtobufAot` so bundler tree-shaking cannot drop it
 *   (esbuild removed a plain local-map version from the pre-built handler
 *   bundle), and so every copy shares one map regardless of which module
 *   initialises first.
 * - The emitted block is NOT "use strict": `Function`-compiled code runs in
 *   sloppy mode, and a plain CommonJS-style top level matches that.
 * - The strict constructor reader stays as the fallback for plain-form
 *   constructor sources; any other miss throws loudly rather than guessing.
 */

/**
 * The helper appended to every patched copy of `@protobufjs/codegen`.
 * Expects `./__shipin-aot.js` next to the codegen module; absence degrades to
 * the constructor reader, which fails loudly on non-constructor shapes.
 */
export const RUNTIME_HELPER_SOURCE = String.raw`
function __shipinCodegen(source, scopeNames, scopeValues) {
  var map = (globalThis.__shipinProtobufAot ||= Object.create(null));
  var factory = map[source];
  if (factory) {
    return scopeNames ? factory.apply(null, scopeValues) : factory();
  }
  return __shipinBuildCtor(source);
}

function __shipinBuildCtor(source) {
  var body = source.replace(/^return /, "");
  var lines = body.split("\n");
  var head = lines[0].match(/^function\s+([\w$]+)\s*\(\s*p\s*\)\s*\{\s*$/);
  if (!head) {
    throw new Error("[__shipinCodegen] no AOT entry and unrecognised protobufjs constructor template: " + JSON.stringify(body.slice(0, 160)));
  }
  var name = head[1];
  var copyStart = -1;
  for (var i = 1; i < lines.length; i++) {
    if (lines[i].indexOf("Object.keys(p)") !== -1) { copyStart = i; break; }
  }
  if (copyStart === -1) {
    throw new Error("[__shipinCodegen] copy loop not found in " + name);
  }
  var defaults = [];
  for (var i = 1; i < copyStart; i++) {
    var line = lines[i].replace(/^\s+|\s+$/g, "");
    if (line === "") continue;
    if (line.slice(0, 4) !== "this") {
      throw new Error("[__shipinCodegen] unexpected statement in " + name + ": " + JSON.stringify(line));
    }
    var eq = line.indexOf("=");
    if (eq === -1) {
      throw new Error("[__shipinCodegen] missing assignment in " + name + ": " + JSON.stringify(line));
    }
    var prop = __shipinParseProp(line.slice(4, eq).replace(/\s+$/g, ""), name);
    var raw = line.slice(eq + 1).replace(/;\s*$/, "").replace(/^\s+|\s+$/g, "");
    var kind = "literal";
    var value = null;
    if (raw === "[]") { kind = "array"; }
    else if (raw === "{}") { kind = "object"; }
    else if (/^-?\d+(\.\d+)?$/.test(raw)) { value = Number(raw); }
    else if (raw === "true" || raw === "!0") { value = true; }
    else if (raw === "false" || raw === "!1") { value = false; }
    else if (raw === "null") { value = null; }
    else if (/^"[^"\\]*"$/.test(raw) || /^'[^'\\]*'$/.test(raw)) { value = raw.slice(1, -1); }
    else {
      throw new Error("[__shipinCodegen] unrecognised default value " + JSON.stringify(raw) + " for " + name + prop);
    }
    defaults.push([prop, kind, value]);
  }
  var copy = lines.slice(copyStart).join("\n");
  if (copy.indexOf("this[ks[i]]=p[ks[i]]") === -1 || copy.indexOf("ks[i]!==\"__proto__\"") === -1) {
    throw new Error("[__shipinCodegen] unrecognised copy loop in " + name + ": " + JSON.stringify(copy.slice(0, 200)));
  }
  var Ctor = function (p) {
    for (var i = 0; i < defaults.length; i++) {
      var d = defaults[i];
      this[d[0]] = d[1] === "array" ? [] : d[1] === "object" ? {} : d[2];
    }
    if (p) {
      for (var ks = Object.keys(p), i = 0; i < ks.length; ++i) {
        if (p[ks[i]] != null && ks[i] !== "__proto__") {
          this[ks[i]] = p[ks[i]];
        }
      }
    }
  };
  try {
    Object.defineProperty(Ctor, "name", { value: name });
  } catch (e) {}
  return Ctor;
}

function __shipinParseProp(lhs, typeName) {
  if (lhs.charAt(0) === ".") {
    var ident = lhs.slice(1);
    if (!/^[\w$]+$/.test(ident)) {
      throw new Error("[__shipinCodegen] unrecognised property " + JSON.stringify(lhs) + " in " + typeName);
    }
    return ident;
  }
  if (lhs.charAt(0) === "[" && lhs.charAt(lhs.length - 1) === "]") {
    var inner = lhs.slice(1, -1).replace(/^\s+|\s+$/g, "");
    if (/^\d+$/.test(inner)) return inner;
    if (/^"[^"\\]*"$/.test(inner) || /^'[^'\\]*'$/.test(inner)) return inner.slice(1, -1);
  }
  throw new Error("[__shipinCodegen] unrecognised property " + JSON.stringify(lhs) + " in " + typeName);
}

/**
 * Response-body decoding for gax's REST call sites under workerd.
 *
 * Observed at runtime (probed on local workerd against live Firestore):
 * gax's HTTP transport (gaxios, responseType:'stream') delivers
 * responses whose .body is a Node PassThrough stream, the body bytes
 * are gzip-encoded (the transport requests gzip; workerd's Node-HTTP
 * compat layer does not decompress), and NO content-encoding header is
 * present. The header is therefore useless as a signal; the gzip magic
 * bytes are not. gax's streaming call site drives the body through Node
 * stream.pipeline, which also crashes under workerd when errors
 * propagate ("Cannot set property socket of #<IncomingMessage>"), so the
 * streaming site drives the parser directly instead of through
 * pipeline.
 */
function __shipinCollectBytes(response) {
  var body = response && response.body;
  var p;
  if (body && typeof body.on === "function" && typeof body.pipe === "function") {
    // Node Readable (gaxios's PassThrough under workerd).
    p = new Promise(function (resolve, reject) {
      var chunks = [];
      body.on("data", function (c) { chunks.push(Buffer.from(c)); });
      body.on("end", function () { resolve(Buffer.concat(chunks)); });
      body.on("error", function (e) { reject(e); });
    });
  } else if (body && typeof body.getReader === "function") {
    // Web ReadableStream.
    p = (function () {
      var reader = body.getReader();
      var out = [];
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) return out;
          out.push(r.value);
          return pump();
        });
      }
      return pump().then(function (chunks) {
        var total = 0;
        for (var i = 0; i < chunks.length; i++) total += chunks[i].length;
        var res = new Uint8Array(total);
        var off = 0;
        for (var j = 0; j < chunks.length; j++) { res.set(chunks[j], off); off += chunks[j].length; }
        return res;
      });
    })();
  } else if (body && body instanceof ArrayBuffer) {
    p = Promise.resolve(new Uint8Array(body));
  } else if (body && typeof body.byteLength === "number") {
    p = Promise.resolve(new Uint8Array(body));
  } else if (body && typeof body.arrayBuffer === "function") {
    p = body.arrayBuffer().then(function (b) { return new Uint8Array(b); });
  } else {
    // Empty / absent body (204 responses): zero bytes is the right value.
    p = Promise.resolve(new Uint8Array(0));
  }
  return p.then(function (raw) {
    if (!(raw instanceof Uint8Array)) raw = new Uint8Array(raw);
    return __shipinGunzip(raw);
  });
}

function __shipinGunzip(raw) {
  // Gzip magic: 0x1f 0x8b. Sniffed, not header-checked: the header was
  // observed to be absent on exactly the responses that are compressed.
  if (!raw || raw.length < 2 || raw[0] !== 0x1f || raw[1] !== 0x8b) {
    return Promise.resolve(raw);
  }
  if (typeof DecompressionStream !== "function") {
    // No decoder available: hand the raw bytes through so the caller fails
    // with a recognizable content error instead of a silent no-op.
    return Promise.resolve(raw);
  }
  var ds = new DecompressionStream("gzip");
  var writer = ds.writable.getWriter();
  var reader = ds.readable.getReader();
  var out = [];
  return Promise.resolve()
    .then(function () { return writer.write(raw); })
    .then(function () { return writer.close(); })
    .then(function () {
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) {
            var total = 0;
            for (var i = 0; i < out.length; i++) total += out[i].length;
            var res = new Uint8Array(total);
            var off = 0;
            for (var j = 0; j < out.length; j++) { res.set(out[j], off); off += out[j].length; }
            return res;
          }
          out.push(r.value);
          return pump();
        });
      }
      return pump();
    });
}

/**
 * Replaces gax's streaming call site — the Node stream.pipeline form that
 * feeds the raw response body into the StreamArrayParser with a completion
 * callback. Takes (response, parser, done) instead.
 *
 * Node's stream.pipeline is broken under workerd when errors propagate
 * (it assigns to the IncomingMessage's getter-only .socket during
 * cleanup), so the parser is driven directly: collect the body bytes,
 * gunzip when the magic bytes say so, write + end. The done callback keeps
 * pipeline's callback semantics: called exactly once, null on success,
 * Error on failure.
 */
function __shipinFeedParser(response, parser, done) {
  var settled = false;
  function finish(err) {
    if (settled) return;
    settled = true;
    done(err ? err : null);
  }
  parser.on("error", function (e) { finish(e); });
  __shipinCollectBytes(response).then(
    function (decoded) {
      // A zero-length write makes gax's StreamArrayParser _transform read
      // chunk[0] === undefined and reject; skip it (empty 204 bodies).
      if (decoded.length > 0) parser.write(decoded);
      parser.end();
      parser.on("finish", function () { finish(null); });
    },
    function (err) { finish(err); }
  );
}

/**
 * Replaces gax's unary call site — the Promise.all form that passes the raw
 * response.arrayBuffer result into decodeResponse. Takes (response) and
 * returns a Promise of the decoded (gunzipped when the magic bytes say so)
 * ArrayBuffer. Handles Node-stream bodies that Web Response.arrayBuffer()
 * does not cover.
 */
function __shipinDecodeBuffer(response) {
  return __shipinCollectBytes(response).then(function (u8) {
    var ab = new ArrayBuffer(u8.byteLength);
    new Uint8Array(ab).set(u8);
    return ab;
  });
}
`;

/**
 * Builds the AOT assignment statements that are inlined into every patched
 * copy of `@protobufjs/codegen`, ahead of RUNTIME_HELPER_SOURCE.
 *
 * Inlined rather than a sibling module: OpenNext's external-module require
 * shim has been observed to return `undefined` for a missing sibling instead
 * of throwing, which would silently blank the AOT map. There is no load path
 * to fail when the map is part of the same file.
 *
 * @param {Array<{ params: string[] | null, source: string }>} units
 *   Captured codegen finishes. `params` is the scoped form's parameter array
 *   (source as its last element) or null for the plain form.
 * @returns {string} Assignment statements against `__shipinAot`.
 */
export function buildAotAssignments(units) {
  const bySource = new Map();
  for (const unit of units) {
    const source = unit.source;
    if (typeof source !== "string" || !source.startsWith("return function ")) {
      throw new Error(
        `[protobuf-aot] unexpected codegen source: ${JSON.stringify(String(source).slice(0, 80))}`
      );
    }
    const scopeNames = unit.params ? unit.params.slice(0, -1).join(", ") : "";
    const previous = bySource.get(source);
    if (previous !== undefined && previous !== scopeNames) {
      throw new Error(
        `[protobuf-aot] source compiled with two different scopes: ${JSON.stringify(source.slice(0, 80))}`
      );
    }
    bySource.set(source, scopeNames);
  }

  const lines = [
    "// Generated by scripts/cloudflare/patch-protobufjs-codegen.mjs.",
    "// Protobufjs generated functions, AOT-compiled for workerd (no eval).",
    "// Anchored to globalThis: a bare local map is dead code to the bundler",
    "// (observed: esbuild dropped the whole block from the pre-built handler",
    "// bundle), while global writes are observable side effects it keeps.",
    "var __shipinAot = (globalThis.__shipinProtobufAot ||= Object.create(null));",
  ];
  for (const [source, scopeNames] of bySource) {
    lines.push(
      `__shipinAot[${JSON.stringify(source)}] = function (${scopeNames}) { ${source} };`
    );
  }
  return lines.join("\n") + "\n";
}
