// Idempotent patch for google-gax StreamProxy.newStreamingRetryRequest.
//
// Fixes two failure modes in the fallback streaming-retry loop:
//  1. Unbounded retry loop: when the caller supplies neither totalTimeoutMillis
//     nor maxRetries (e.g. descriptors built straight from proto), the timeout
//     math collapses to zero, throwIfMaxRetriesOrTotalTimeoutExceeded never
//     fires, and `retries` increments forever on non-retryable errors
//     (reproduced with BatchGetDocuments + newTransaction 400 INVALID_ARGUMENT).
//     Fix: default to a 30s bounded window when neither bound is set.
//  2. Crash on missing backoffSettings: reading any field off a missing
//     settings object threw TypeError instead of retrying.
//     Fix: default the whole object via createDefaultBackoffSettings().
//
// Run idempotently, e.g. from a postinstall hook:
//   node scripts/patches/patch-google-gax-streaming-retry-bound.cjs
// Regression test: scripts/regression/nonretryable-stream-terminates.test.mjs
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const target = path.join(
  __dirname,
  "..",
  "..",
  "node_modules",
  "google-gax",
  "build",
  "src",
  "streamingCalls",
  "streaming.js"
);
let data;
try {
  data = fs.readFileSync(target, "utf8");
} catch (e) {
  console.error(
    `patch-google-gax-streaming-retry-bound: cannot read ${target}: ${e.message}`
  );
  process.exit(1);
}

const before = data;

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

const alreadyPatched = data.includes("Guard against an unbounded retry loop");

if (alreadyPatched) {
  console.log(
    "patch-google-gax-streaming-retry-bound: already applied, skipping"
  );
} else if (data.includes(oldTotalTimeout)) {
  data = data.replace(oldTotalTimeout, newTotalTimeout);
  fs.writeFileSync(target, data, "utf8");
  console.log(
    "patch-google-gax-streaming-retry-bound: patched newStreamingRetryRequest (bounded retry window + backoffSettings default)"
  );
} else {
  console.error(
    "patch-google-gax-streaming-retry-bound: target text not found — google-gax version may have changed; refusing to guess. Files patched: 0"
  );
  process.exit(1);
}

// Verify: the patched file must still parse.
try {
  require("node:vm").Script = require("node:vm").Script; // noop keeps linters calm
  new (require("node:vm").Script)(fs.readFileSync(target, "utf8"), {
    filename: target,
  });
  console.log("patch-google-gax-streaming-retry-bound: patched file parses OK");
} catch (e) {
  // Restore on failure so a broken node_modules never ships.
  if (!alreadyPatched && data !== before)
    fs.writeFileSync(target, before, "utf8");
  console.error(
    `patch-google-gax-streaming-retry-bound: patched file failed to parse (${e.message}); reverted`
  );
  process.exit(1);
}
