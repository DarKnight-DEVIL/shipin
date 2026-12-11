// Regression test: unbounded retry loop on non-retryable errors in
// StreamProxy.newStreamingRetryRequest.
//
// Reproduces the BatchGetDocuments(newTransaction) 400 INVALID_ARGUMENT case:
// a server-streaming RPC whose stream emits a non-retryable error, with
// neither totalTimeoutMillis nor maxRetries set in the backoff settings.
// Before the fix, the fallback retry loop collapsed its timeout math to zero
// and incremented `retries` forever; after the fix, the stream terminates
// with the underlying error within the 30s bounded window.
//
// Run: node scripts/regression/nonretryable-stream-terminates.test.mjs
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { createRequire } from "node:module";

const require_ = createRequire(new URL("../../package.json", import.meta.url));
// google-gax restricts subpath exports (even './package.json'); load the
// compiled module by absolute filesystem path instead.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const gaxDir = dirname(
  fileURLToPath(
    new URL("../../node_modules/google-gax/package.json", import.meta.url)
  )
);
const gax = require_(join(gaxDir, "build/src/streamingCalls/streaming.js"));

const StreamType = { SERVER_STREAMING: 1, BIDI_STREAMING: 2 };
const Status = { INVALID_ARGUMENT: 3 };

function makeProxy(backoffSettings) {
  const proxy = Object.create(gax.StreamProxy.prototype);
  proxy.type = StreamType.SERVER_STREAMING;
  proxy.rest = false;
  proxy.gaxServerStreamingRetries = true;
  proxy.descriptor = { streaming: StreamType.SERVER_STREAMING };
  // apiCall whose stream immediately emits a non-retryable 400, every attempt.
  proxy.apiCall = () => {
    const s = new PassThrough({ objectMode: true });
    setImmediate(() =>
      s.emit(
        "error",
        Object.assign(new Error("nope"), { code: Status.INVALID_ARGUMENT })
      )
    );
    return s;
  };
  proxy.retry = {
    retryCodes: backoffSettings.retryCodes ?? [],
    backoffSettings,
  };
  return proxy;
}

const origNewStreamingRetryRequest =
  gax.StreamProxy.prototype.newStreamingRetryRequest;

async function testTerminatesWithUnderlyingError() {
  // The exact shape that used to loop forever: neither bound set.
  const backoff = {
    retryCodes: [],
    totalTimeoutMillis: undefined,
    maxRetries: undefined,
    initialRpcTimeoutMillis: undefined,
    retryDelayMultiplier: 1,
    maxRetryDelayMillis: 0,
    rpcTimeoutMultiplier: 1,
    maxRpcTimeoutMillis: 0,
    totalTimeoutRegexp: undefined,
    totalTimeoutRegexpBrackets: undefined,
  };
  const proxy = makeProxy(backoff);
  const start = Date.now();
  const retryStream = origNewStreamingRetryRequest.call(proxy, {
    request: proxy.apiCall,
    retry: proxy.retry,
  });
  const err = await new Promise((resolve, reject) => {
    const t = setTimeout(
      () =>
        reject(
          new Error("retryStream did not terminate within 8s — still looping")
        ),
      8000
    );
    retryStream.once("error", (e) => {
      clearTimeout(t);
      resolve(e);
    });
  });
  const elapsed = Date.now() - start;
  assert.match(
    String(err?.message || err),
    /nope|INVALID_ARGUMENT|retry/i,
    "stream should surface the underlying non-retryable error, not a hang"
  );
  assert.ok(elapsed < 8000, `terminated in ${elapsed}ms`);
  console.log(
    `ok: retryStream terminated in ${elapsed}ms with: ${String(err.message).slice(0, 80)}`
  );
}

async function testExplicitBoundsStillHonored() {
  // Callers who set one of the two bounds keep their exact semantics. With a
  // retry code configured, the 400 is retried until totalTimeoutMillis elapses.
  const backoff = {
    retryCodes: [Status.INVALID_ARGUMENT],
    totalTimeoutMillis: 500,
    maxRetries: undefined,
    initialRetryDelayMillis: 10,
    retryDelayMultiplier: 1,
    maxRetryDelayMillis: 10,
    initialRpcTimeoutMillis: 100,
    rpcTimeoutMultiplier: 1,
    maxRpcTimeoutMillis: 10,
  };
  const proxy = makeProxy(backoff);
  const start = Date.now();
  const retryStream = origNewStreamingRetryRequest.call(proxy, {
    request: proxy.apiCall,
    retry: proxy.retry,
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error("did not terminate within 5s")),
      5000
    );
    retryStream.once("error", (e) => {
      clearTimeout(t);
      resolve(e);
    });
  });
  const elapsed = Date.now() - start;
  assert.ok(
    elapsed >= 400 && elapsed < 5000,
    `explicit totalTimeoutMillis honored (took ${elapsed}ms)`
  );
  console.log(
    `ok: explicit totalTimeoutMillis=500 honored, terminated in ${elapsed}ms`
  );
}

async function testUnboundedDefaultsToBoundedWindow() {
  // The exact original failure shape: retry code configured and matching, but
  // neither totalTimeoutMillis nor maxRetries set. Before the fix this looped
  // forever; after the fix a 30s bounded window is armed. Verify via the
  // throwIfMaxRetriesOrTotalTimeoutExceeded instrumentation rather than
  // waiting out the full window.
  const backoff = {
    retryCodes: [Status.INVALID_ARGUMENT],
    totalTimeoutMillis: undefined,
    maxRetries: undefined,
    initialRetryDelayMillis: 10,
    retryDelayMultiplier: 1,
    maxRetryDelayMillis: 10,
    initialRpcTimeoutMillis: undefined,
    rpcTimeoutMultiplier: 1,
    maxRpcTimeoutMillis: 10,
  };
  const seen = [];
  const orig =
    gax.StreamProxy.prototype.throwIfMaxRetriesOrTotalTimeoutExceeded;
  gax.StreamProxy.prototype.throwIfMaxRetriesOrTotalTimeoutExceeded = function (
    ...args
  ) {
    seen.push({ deadline: args[0], totalTimeout: args[4] });
    return orig.apply(this, args);
  };
  try {
    const proxy = makeProxy(backoff);
    const retryStream = origNewStreamingRetryRequest.call(proxy, {
      request: proxy.apiCall,
      retry: proxy.retry,
    });
    await new Promise((resolve) => {
      retryStream.once("error", resolve);
      setTimeout(resolve, 300); // just enough attempts to arm the window
    });
  } finally {
    gax.StreamProxy.prototype.throwIfMaxRetriesOrTotalTimeoutExceeded = orig;
  }
  assert.ok(seen.length > 0, "throwIf should have been called during retries");
  const first = seen[0];
  assert.equal(
    first.totalTimeout,
    30000,
    "neither bound set must default to the 30s bounded window, not undefined"
  );
  const armed = first.deadline - Date.now();
  assert.ok(
    armed > 25000 && armed <= 30000,
    `deadline should be armed ~30s out (armed ${Math.round(armed)}ms)`
  );
  console.log(
    `ok: unbounded case defaults to a ${Math.round(armed / 100) / 10}s bounded window (was: infinite loop)`
  );
}

try {
  await testTerminatesWithUnderlyingError();
  await testExplicitBoundsStillHonored();
  await testUnboundedDefaultsToBoundedWindow();
  console.log(
    "PASS: non-retryable stream errors now terminate instead of looping forever"
  );
  // Test 3's retryStream keeps retrying inside its 30s bounded window; those
  // timers hold the event loop open, so exit explicitly once assertions pass.
  process.exit(0);
} catch (e) {
  console.error("FAIL:", e.message);
  process.exit(1);
}
