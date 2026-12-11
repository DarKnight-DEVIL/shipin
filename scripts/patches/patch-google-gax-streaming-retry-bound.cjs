// Idempotent patch for google-gax StreamProxy streaming-call handling.
//
// Fixes three failure modes, in every bundled google-gax copy:
//  1. Unbounded retry loop: when the caller supplies neither totalTimeoutMillis
//     nor maxRetries (e.g. descriptors built straight from proto), the timeout
//     math collapses to zero, throwIfMaxRetriesOrTotalTimeoutExceeded never
//     fires, and `retries` increments forever on non-retryable errors
//     (reproduced with BatchGetDocuments + newTransaction 400 INVALID_ARGUMENT).
//     Fix: default to a 30s bounded window when neither bound is set.
//  2. Crash on missing backoffSettings: reading any field off a missing
//     settings object threw TypeError instead of retrying.
//     Fix: default the whole object via createDefaultBackoffSettings().
//  3. "streamX.on is not a function" at eos/Duplexify.setReadable: the
//     fallback-REST apiCall can hand back a bare canceller object ({ cancel })
//     instead of a stream (e.g. when requestEncoder throws synchronously).
//     Handing that to setReadable makes end-of-stream throw, masking the real
//     encoder error. Fix: in StreamProxy.setStream's REST branch, detect the
//     non-stream, log a diagnostic (SETSTREAM_NON_STREAM ctor=... keys=...),
//     swap in a real PassThrough and destroy it with an underlying error so
//     the true failure surfaces via the stream and _callback.
//
// The deploy bundles TWO google-gax copies: the hoisted top-level one and a
// nested 5.0.4 under @google-cloud/firestore-api (which @google-cloud/firestore
// actually loads at runtime). Patch every copy that has the streaming module.
//
// Run idempotently, e.g. from a postinstall hook:
//   node scripts/patches/patch-google-gax-streaming-retry-bound.cjs
// Regression test: scripts/regression/nonretryable-stream-terminates.test.mjs
// (covers fix 1; fixes 2 and 3 are exercised by the deploy smoke gate, which
// hits a streaming BatchGetDocuments with newTransaction through workerd)
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const repoRoot = path.join(__dirname, "..", "..");
const roots = [
  path.join(repoRoot, "node_modules"),
  path.join(
    repoRoot,
    "node_modules",
    "@google-cloud",
    "firestore-api",
    "node_modules"
  ),
];
const targets = [];
for (const root of roots) {
  const t = path.join(
    root,
    "google-gax",
    "build",
    "src",
    "streamingCalls",
    "streaming.js"
  );
  if (fs.existsSync(t)) targets.push(t);
}
const fallbackTargets = [];
for (const root of roots) {
  const t = path.join(
    root,
    "google-gax",
    "build",
    "src",
    "fallbackServiceStub.js"
  );
  if (fs.existsSync(t)) fallbackTargets.push(t);
}
if (targets.length === 0) {
  console.error(
    "patch-google-gax-streaming-retry-bound: no google-gax streaming.js under any known root; nothing patched"
  );
  process.exit(1);
}

// Edit 1: default missing backoffSettings + bounded window when neither bound set.
const oldTotalTimeout =
  "        const totalTimeout = retry.backoffSettings.totalTimeoutMillis ?? undefined;\n" +
  "        const maxRetries = retry.backoffSettings.maxRetries ?? undefined;";
const newTotalTimeout =
  "        // Guard against an unbounded retry loop: when a caller supplies neither\n" +
  "        // totalTimeoutMillis nor maxRetries (e.g. the createDefaultBackoffSettings\n" +
  "        // fallback), the timeout math below collapses to zero and `retries`\n" +
  "        // increments forever on non-retryable errors, because\n" +
  "        // throwIfMaxRetriesOrTotalTimeoutExceeded only fires when one of the two\n" +
  "        // bounds is actually set. Default to a bounded window instead so the\n" +
  "        // underlying error still surfaces, just within a sane time frame.\n" +
  "        // Also guard against `backoffSettings` being missing entirely — some\n" +
  "        // descriptors built straight from proto carry no retry config at all,\n" +
  "        // and reading any field off undefined crashed instead of retrying.\n" +
  "        retry.backoffSettings ??= (0, gax_1.createDefaultBackoffSettings)();\n" +
  "        const totalTimeout =\n" +
  "            retry.backoffSettings.totalTimeoutMillis ??\n" +
  "            (retry.backoffSettings.maxRetries === undefined ? 30000 : undefined);\n" +
  "        const maxRetries = retry.backoffSettings.maxRetries ?? undefined;";

// Edit 2: REST branch of setStream — a bare canceller object must not reach
// setReadable (eos would throw "streamX.on is not a function" and mask the
// real encoder error). Detect it, log a diagnostic, swap in a real PassThrough
// and destroy it with an underlying error so the failure surfaces properly.
const oldRestBranch =
  "            if (this.rest) {\n" +
  "                const stream = apiCall(argument, this._callback);\n" +
  "                this.stream = stream;\n" +
  "                this.setReadable(stream);\n" +
  "            }";
const newRestBranch =
  "            if (this.rest) {\n" +
  "                const stream = apiCall(argument, this._callback);\n" +
  "                // A fallback-REST apiCall can hand back a bare canceller object\n" +
  "                // ({ cancel }) instead of a stream — e.g. when requestEncoder\n" +
  "                // throws synchronously and the stub returns early. Handing that\n" +
  "                // to setReadable makes end-of-stream throw\n" +
  '                // "streamX.on is not a function", which masks the real encoder\n' +
  "                // error. Route the underlying error through the stream instead.\n" +
  "                if (!stream || typeof stream.on !== 'function') {\n" +
  "                    // Diagnostic probe: identify what the apiCall actually returned.\n" +
  "                    console.error('SETSTREAM_NON_STREAM ctor=' +\n" +
  "                        (stream && stream.constructor ? stream.constructor.name : 'null') +\n" +
  "                        ' keys=' + (stream ? Object.keys(stream).slice(0, 8).join('|') : 'null'));\n" +
  "                    const underlying = new Error('apiCall returned a non-stream object in the REST branch; the real failure should arrive via _callback or the request encoder');\n" +
  "                    const readable = new stream_1.PassThrough({ objectMode: true });\n" +
  "                    this.stream = readable;\n" +
  "                    this.setReadable(readable);\n" +
  "                    this.destroy(underlying);\n" +
  "                    return;\n" +
  "                }\n" +
  "                this.stream = stream;\n" +
  "                this.setReadable(stream);\n" +
  "            }";

// Edit 3: fallbackServiceStub — construct StreamArrayParser BEFORE the encoder
// runs, and on a synchronous requestEncoder throw, emit the real error on the
// parser and return it (instead of a bare { cancel } object) for streaming
// RPCs. Otherwise StreamProxy.setStream hands the non-stream to setReadable
// and end-of-stream throws the masked "streamX.on is not a function".
const oldEncoderThrow =
  "            let fetchParameters;\n" +
  "            try {\n" +
  "                fetchParameters = requestEncoder(rpc, protocol, servicePath, servicePort, request, numericEnums, minifyJson);\n" +
  "            }\n" +
  "            catch (err) {\n" +
  "                // we could not encode parameters; pass error to the callback\n" +
  "                // and return a no-op canceler object.\n" +
  "                if (callback) {\n" +
  "                    callback(err);\n" +
  "                }\n" +
  "                return {\n" +
  "                    cancel() { },\n" +
  "                };\n" +
  "            }";
// NOTE: the parser is constructed LATER in the upstream file (after this
// catch), so this replacement must not declare one — a second `const
// streamArrayParser` is a SyntaxError and the patch's own parse check would
// reject it. Create it lazily inside the streaming branch instead.
const newEncoderThrow =
  "            let fetchParameters;\n" +
  "            try {\n" +
  "                fetchParameters = requestEncoder(rpc, protocol, servicePath, servicePort, request, numericEnums, minifyJson);\n" +
  "            }\n" +
  "            catch (err) {\n" +
  "                // we could not encode parameters; pass error to the callback,\n" +
  "                // and for streaming callers also surface it on a real parser\n" +
  "                // stream. Returning only the bare no-op canceller made\n" +
  "                // StreamProxy.setStream hand a non-stream to\n" +
  "                // Duplexify.setReadable, so end-of-stream threw\n" +
  '                // "streamX.on is not a function" and masked this failure.\n' +
  "                if (callback) {\n" +
  "                    callback(err);\n" +
  "                }\n" +
  "                if (rpc.responseStream) {\n" +
  "                    const parser = new streamArrayParser_1.StreamArrayParser(rpc);\n" +
  "                    parser.emit('error', err);\n" +
  "                    return parser;\n" +
  "                }\n" +
  "                return {\n" +
  "                    cancel() { },\n" +
  "                };\n" +
  "            }";

let failures = 0;
for (const target of targets) {
  try {
    patchOne(target);
  } catch (e) {
    failures++;
    console.error(
      `patch-google-gax-streaming-retry-bound: FAILED for ${target}: ${e.message}`
    );
  }
}
for (const target of fallbackTargets) {
  try {
    patchFallbackOne(target);
  } catch (e) {
    failures++;
    console.error(
      `patch-google-gax-streaming-retry-bound: FAILED for ${target}: ${e.message}`
    );
  }
}
process.exit(failures > 0 ? 1 : 0);

function patchFallbackOne(target) {
  const before = fs.readFileSync(target, "utf8");
  let data = before;

  // Either wording means a previous run already fixed this file: the earlier
  // patch moved the parser declaration up (and would now produce a duplicate),
  // so treat that shape as applied too rather than re-patching it.
  const fallbackApplied =
    data.includes("surface it on a real parser") ||
    data.includes("streaming callers also emit it on the parser");
  if (fallbackApplied) {
    console.log(
      `patch-google-gax-streaming-retry-bound: ${target} fallback-stub fix already applied, skipping`
    );
    return;
  }
  if (!data.includes(oldEncoderThrow)) {
    throw new Error(
      "fallback encoder-throw target text not found — google-gax version may have changed; refusing to guess"
    );
  }
  data = data.replace(oldEncoderThrow, newEncoderThrow);
  fs.writeFileSync(target, data, "utf8");
  try {
    new vm.Script(fs.readFileSync(target, "utf8"), { filename: target });
    console.log(
      `patch-google-gax-streaming-retry-bound: patched + parses OK: ${target}`
    );
  } catch (e) {
    fs.writeFileSync(target, before, "utf8");
    throw new Error(`patched file failed to parse (${e.message}); reverted`);
  }
}

function patchOne(target) {
  const before = fs.readFileSync(target, "utf8");
  let data = before;

  const retryBoundApplied = data.includes(
    "Guard against an unbounded retry loop"
  );
  const restGuardApplied = data.includes("SETSTREAM_NON_STREAM");

  if (retryBoundApplied && restGuardApplied) {
    console.log(
      `patch-google-gax-streaming-retry-bound: ${target} already applied, skipping`
    );
    return;
  }

  if (!retryBoundApplied) {
    if (!data.includes(oldTotalTimeout)) {
      throw new Error(
        "retry-bound target text not found — google-gax version may have changed; refusing to guess"
      );
    }
    data = data.replace(oldTotalTimeout, newTotalTimeout);
  }

  if (!restGuardApplied) {
    if (!data.includes(oldRestBranch)) {
      throw new Error(
        "REST-branch target text not found — google-gax version may have changed; refusing to guess"
      );
    }
    data = data.replace(oldRestBranch, newRestBranch);
  }

  fs.writeFileSync(target, data, "utf8");

  // Verify: the patched file must still parse; restore on failure so a broken
  // node_modules never ships.
  try {
    new vm.Script(fs.readFileSync(target, "utf8"), { filename: target });
    console.log(
      `patch-google-gax-streaming-retry-bound: patched + parses OK: ${target}`
    );
  } catch (e) {
    fs.writeFileSync(target, before, "utf8");
    throw new Error(`patched file failed to parse (${e.message}); reverted`);
  }
}
