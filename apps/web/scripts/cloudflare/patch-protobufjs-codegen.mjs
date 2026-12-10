#!/usr/bin/env node
/**
 * Post-build patch: guard protobufjs's dynamic codegen for the Workers build.
 *
 * Why this exists: `@google-cloud/firestore` imports `@grpc/proto-loader`,
 * whose `protobufjs/ext/descriptor` calls `Root.fromJSON(...)` at module
 * initialisation, which reaches `@protobufjs/codegen`'s
 * `Function.apply(null, args)` — dynamic code generation that workerd
 * forbids (`EvalError: Code generation from strings disallowed`). The crash
 * fires when the firestore module is first loaded, so any route touching
 * Firestore (including /api/health) 500s. Upstream confirms the adapter
 * cannot fix it (opennextjs/opennextjs-cloudflare#1301).
 *
 * Targets: every bundled handler copy AND the external module tree copy of
 * `@protobufjs/codegen` — rebuilds regenerate all of them, so the patcher
 * runs over the whole set every time.
 *
 * Why it is safe HERE: the Workers deployment configures Firestore with
 * `preferRest: true` (see createAdminDb in lib/firebaseAdmin.ts) — the REST
 * transport serialises with JSON, and the protobufjs-generated constructors/
 * encoders are only ever invoked by the gRPC transport. The guard replaces
 * the codegen call with a try/catch that falls back to a no-op function, so
 * module initialisation completes and the generated functions are simply
 * never used. If the deployment ever moves back to gRPC, this patch must be
 * removed first.
 *
 * Idempotence: the replacement carries a GUARD marker; a file containing it
 * is skipped, so re-running (or running on an already-patched build) cannot
 * corrupt the code a second time.
 *
 * Failure mode: if no pattern matches any file, the script exits non-zero —
 * either the bundler/protobufjs changed shape (re-inspect before updating)
 * or the patch is obsolete. Never deploy an unverified assumption.
 *
 * Run after `npm run cf:build`, before `wrangler deploy`.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const TARGETS = [
  ".open-next/server-functions/default/handler.mjs",
  ".open-next/server-functions/default/apps/web/handler.mjs",
  ".open-next/middleware/handler.mjs",
  ".open-next/server-functions/default/node_modules/@protobufjs/codegen/index.js",
  ".open-next/middleware/node_modules/@protobufjs/codegen/index.js",
].map((p) => path.join(process.cwd(), p));

const HANDLERS = TARGETS.filter(existsSync);
if (HANDLERS.length === 0) {
  console.error("No targets found under .open-next — run cf:build first.");
  process.exit(1);
}

/** Marker proving a file is already patched; makes re-runs safe. */
const GUARD = "__SHIPIN_PROTOBUF_GUARD__";

/**
 * The two dynamic-codegen shapes in @protobufjs/codegen (index.js lines 52
 * and 54), in both source (` scopeParams`) and minified (`a`) argument
 * forms. The replacement reads the original arguments from `arguments`
 * instead of interpolating them, so the pattern cannot re-match its own
 * output.
 */
const REPLACEMENTS = [
  {
    pattern:
      /Function\.apply\(null,\s*[\w$]+\)\.apply\(null,\s*[\w$]+\)/g,
    replacement:
      "(function(){try{return Function.apply(null,arguments[0]).apply(null,arguments[1])}catch(e){/* " +
      GUARD +
      " */return function(){}}})()",
  },
  {
    pattern: /return Function\(\s*[\w$]+\)\(\)/g,
    replacement:
      "(function(){try{return Function(arguments[0])()}catch(e){/* " +
      GUARD +
      " */return function(){}}})()",
  },
];

let total = 0;
for (const file of HANDLERS) {
  let patched = readFileSync(file, "utf8");
  if (patched.includes(GUARD)) {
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
  if (fileTotal > 0) {
    writeFileSync(file, patched);
    total += fileTotal;
    console.log(
      `patched ${fileTotal} occurrence(s) in ${path.relative(process.cwd(), file)}`
    );
  }
}

if (total === 0) {
  console.error(
    "No protobufjs codegen patterns matched. Either the bundler changed shape " +
      "(re-inspect the handlers before updating this script) or the patch is " +
      "no longer needed — do not deploy an unverified assumption."
  );
  process.exit(1);
}

console.log(`codegen patched (${total} sites). Deploy the patched build.`);
