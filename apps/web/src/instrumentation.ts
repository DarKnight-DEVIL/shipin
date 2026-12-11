/**
 * Next.js instrumentation hook.
 *
 * Runs once when a new Next.js server instance is initiated, before the
 * server is ready to handle requests. Used for startup validation.
 */

import * as Sentry from "@sentry/nextjs";

import { childLogger } from "@/lib/logger";
import { isCloudflareWorkers } from "@/lib/runtime";
import { installRequestContext } from "@/lib/requestContext";
import { appCheckLogger } from "@/lib/appCheck";
import { getAppCheckAlertTarget } from "@/lib/appCheckMetrics";
import { setErrorReporter } from "@/lib/errorReporterHook";

import { isProduction, validateProductionRequiredEnv } from "@/config/env";
import { denylistMode, denylistOpenRequested } from "@/lib/mfaDenylist";
import { reportAppCheckStatus } from "@/lib/appCheck";
import { reportClientIpTrust } from "@/lib/clientIp";
import {
  isRateLimitingDisabled,
  reportRateLimitStoreStatus,
} from "@/lib/redisRateLimiter";

/**
 * Register is called once when the Next.js server starts.
 * We use it to validate that all production-required environment variables
 * are set, so the server fails fast instead of accepting requests with
 * a misconfigured deployment.
 */
/**
 * Refuse to boot on a configuration that would serve broken endpoints.
 *
 * Throwing alone is not enough: Next logs "an error occurred while loading the
 * instrumentation hook" and keeps the server up, answering requests with 500s.
 * Exiting non-zero makes the platform roll the deployment back. The edge
 * runtime has no `process.exit`, so there the throw is all we can do — hence the
 * single guarded exit here rather than one per call site.
 *
 * Cloudflare Workers is the third runtime: it presents the Node.js API
 * (nodejs_compat), so the edge guard alone would let `process.exit` through -
 * but under workerd an exit has no deployment to roll back, it just kills the
 * request (observed in the first wrangler-dev smoke: every route 500ed).
 * There the boot refusal degrades instead: the fatal is logged, boot
 * continues, and the misconfiguration surfaces through `/api/health`'s
 * degraded status and the cron watchdog - visible, not fatal-per-request.
 */
function failBoot(error: unknown): void {
  console.error(error instanceof Error ? error.message : error);

  if (isCloudflareWorkers()) {
    // Do not throw here. Throwing from register() makes every request fail
    // (OpenNext turns it into a 500 with no detail). Log the fatal, let boot
    // continue, and let /api/health report the deployment as degraded.
    return;
  }

  // `process.exit` is Node-only, and this module is compiled for the edge
  // runtime as well. A literal `process.exit()` call there is reported as an
  // Edge Runtime error on every compile ("A Node.js API is used (process.exit
  // at line: 32)"), even though the guard below makes it unreachable on edge.
  // Reaching the function through `globalThis` keeps it out of the bundler's
  // static Node-API analysis; the runtime check is still what protects us.
  const runtimeProcess = (globalThis as { process?: NodeJS.Process }).process;
  if (
    process.env.NEXT_RUNTIME !== "edge" &&
    typeof runtimeProcess?.exit === "function"
  ) {
    runtimeProcess.exit(1);
  }

  throw error;
}

let appCheckClient:
  | ((
      app?: import("firebase-admin/app").App
    ) => import("firebase-admin/app-check").AppCheck)
  | null = null;
export { appCheckClient };

export async function register() {
  // Hands the request-scope storage its readers: the logger fills
  // `context.requestId` from it and `withErrorHandler` opens the scope. Called
  // explicitly rather than imported for its side effect, because
  // `check:orphan-modules` cannot see a bare import and reported the module as
  // dead code.
  installRequestContext();

  /*
   * Cloudflare Workers experiment: workerd permits dynamic code generation
   * during worker startup but not at request time. The Firestore module
   * chain (@google-cloud/firestore → google-gax → @grpc/proto-loader →
   * protobufjs/ext/descriptor) runs protobufjs codegen at module
   * initialisation, which OpenNext evaluates lazily on the first request —
   * outside the allowed window. Loading it here, the earliest point the
   * server runs, tests whether that counts as startup. Best-effort: a
   * failure here is the same failure the first request would hit.
   */
  if (isCloudflareWorkers()) {
    try {
      await import("firebase-admin/firestore");
    } catch (error) {
      console.error(
        "[instrumentation] Firestore module preload failed (codegen during startup):",
        error instanceof Error ? error.message : error
      );
    }
  }

  // Validate production-required env vars (PAYPAL_WEBHOOK_ID and the shared
  // rate-limit store).
  try {
    validateProductionRequiredEnv();
  } catch (error) {
    failBoot(error);
  }

  // Warn (never throw) when production has no shared rate-limit store: limits
  // are then per-instance, the proxy fails open on infrastructure failures, and
  // /api/health reports `degraded` so monitoring can see it. Crashing at boot
  // would deny service over a variable a human can fix live, and it made a
  // production build impossible to run without a real Upstash database.
  reportRateLimitStoreStatus();

  // A production deployment with the E2E disable switch left in its
  // environment enforces no limit at all — silently, until an incident. Say it
  // once at boot and let /api/health carry it as `degraded`, so the loud path
  // and the quiet path agree about the state.
  if (isProduction && isRateLimitingDisabled()) {
    childLogger({ service: "rate-limiter" }).error(
      "[RateLimiter] RATE_LIMIT_DISABLED=1 is set on a production deployment: no rate limit is enforced. This is the E2E-only switch; unset it and E2E_RATE_LIMITS_DISABLED_ACK. /api/health reports this as degraded."
    );
  }

  // Same shape, one layer deeper: a production deployment that carries
  // MFA_DENYLIST_DEGRADED_MODE=open without its acknowledgement runs the MFA
  // revocation breaker fail-closed (refusing sessions while the store is dark)
  // no matter what the environment says. Silent fail-closed is still a
  // configuration the operator believes is something else, so say it once at
  // boot and let /api/health's `requestedOpen` carry the mismatch.
  if (isProduction && denylistOpenRequested() && denylistMode() === "closed") {
    childLogger({ service: "mfa-denylist" }).error(
      "[MfaDenylist] MFA_DENYLIST_DEGRADED_MODE=open is set on a production deployment without MFA_DENYLIST_DEGRADED_ACK=1: the revocation breaker runs fail-closed (sessions are refused while the store is unreachable). Set the ack to arm the breaker deliberately, or unset the mode."
    );
  }

  // Same pattern for the trust boundary that decides whose budget a request
  // spends. Without it every caller shares one bucket, which on a self-hosted
  // deployment is a site-wide 30 requests a minute — the warning is the only
  // place a human can see that before the 429s start.
  if (process.env.NEXT_RUNTIME !== "edge") {
    await reportClientIpTrust();
  }

  // Same pattern for the carrier feed: without the India Post credentials the
  // tracking page serves the disclosed placeholder feed in production. That is
  // a degraded deployment monitoring must see, not an outage worth causing.
  if (process.env.NEXT_RUNTIME !== "edge") {
    const { reportIndiaPostStatus } =
      await import("@/features/shipments/carriers");
    reportIndiaPostStatus();
  }

  // Validate that every route under src/app/api is classified
  // (public/customer/admin). The proxy rejects unclassified routes with a 500,
  // so a route missing from the table is a broken endpoint, not a warning:
  // throw (and exit below) rather than serving it.
  //
  // Imported dynamically and only on a Node runtime: the edge build has no use
  // for a startup check that ends in `process.exit`. The route list itself is a
  // generated static array, so nothing here touches the filesystem.
  if (process.env.NEXT_RUNTIME !== "edge") {
    try {
      const { assertAllRoutesClassified } =
        await import("@/config/routeClassification");
      const report = assertAllRoutesClassified();

      if (report.skipped) {
        // Expected for a deployed bundle that ships compiled output without src/.
        // routeClassification.test.ts enforces the same invariant in CI, so this
        // is a notice rather than a degraded state.
        const instrumentationLogger = childLogger({
          service: "instrumentation",
        });
        instrumentationLogger.warn(
          `[instrumentation] route classification check skipped: ${report.skipped}`
        );
      }
    } catch (error) {
      // Same reasoning as the env check above: a throw alone leaves Next serving
      // 500s for the affected endpoints, so the deployment must fail instead.
      failBoot(error);
    }
  }

  /*
   * Install structured error tracking.  is shared with client
   * components and cannot import the server-only tracker itself, so the server
   * registers it here: routes then report through the hook.
   */
  try {
    const { captureServerError } = await import("@/lib/errorTracking");
    setErrorReporter((error, options) => {
      void captureServerError(error, options);
    });
  } catch (error) {
    childLogger({ service: "instrumentation" }).warn(
      "[instrumentation] error tracking could not be installed: unhandled route errors will only be logged",
      { error: error instanceof Error ? error.message : String(error) }
    );
  }

  // Wire the server-side Sentry SDK into the process. The init module is a
  // side-effect import — nothing is exported from it, but its `Sentry.init` runs
  // when the file is evaluated. Gated on the Node runtime: instrumentation also
  // runs in the edge runtime, where the node-oriented config does not belong.
  // A missing or empty SENTRY_DSN leaves the deployment healthy (the
  // /api/health probe reports `sentry: false` in that state). A non-empty DSN
  // means the SDK starts capturing unhandled promise rejections, node warnings,
  // and HTTP instrumented spans automatically; our own handlers still call
  // `captureServerError` explicitly for deduplication and alerting.
  //
  // Cloudflare Workers exception: under OpenNext the worker reports
  // NEXT_RUNTIME=nodejs, but the Node SDK's OpenTelemetry instrumentation does
  // not run under workerd — the first smoke test hung boot on it. On Workers
  // the client comes from `worker.ts` instead, which wraps the generated
  // OpenNext handler with `@sentry/nextjs/cloudflare`; this init stays off
  // there so the two never both run.
  if (process.env.NEXT_RUNTIME === "nodejs" && !isCloudflareWorkers()) {
    try {
      await import("@/sentry.server.config");
    } catch (error) {
      childLogger({ service: "instrumentation" }).warn(
        "[instrumentation] Sentry server initialization failed",
        { error: error instanceof Error ? error.message : String(error) }
      );
    }
  }

  // The edge runtime gets its own config the same way: without it, middleware
  // errors never reach Sentry.
  if (process.env.NEXT_RUNTIME === "edge") {
    try {
      await import("@/sentry.edge.config");
    } catch (error) {
      childLogger({ service: "instrumentation" }).warn(
        "[instrumentation] Sentry edge initialization failed",
        { error: error instanceof Error ? error.message : String(error) }
      );
    }
  }

  // Initialize App Check client once at boot to avoid per-request dynamic import overhead.
  // The dynamic import in verifyAppCheckRequest avoids ERR_REQUIRE_ESM at module scope,
  // but after this boot-time initialization we can reuse the same instance.
  try {
    const { getAppCheck } = await import("firebase-admin/app-check");
    appCheckClient = getAppCheck;

    appCheckLogger.info("[AppCheck] Client initialized at boot");
  } catch {
    // If boot-time initialization fails (e.g., ERR_REQUIRE_ESM on edge),
    // fall back to per-request dynamic imports in verifyAppCheckRequest.
    appCheckLogger.warn(
      "[AppCheck] Boot-time client initialization failed, using per-request imports"
    );
  }

  // Warn (never throw) when App Check is enforced without a site key: every
  // browser request is rejected in that state, but crashing at boot would take
  // the deployment down for a configuration a human can fix live. Logged here,
  // surfaced as `degraded` by /api/health.
  reportAppCheckStatus();

  // A quota outage is silent without a channel to announce it: the probe that
  // would catch it is only useful if something watches it. Say so once at boot
  // instead of discovering it during an incident.
  if (isProduction && process.env.NEXT_RUNTIME !== "edge") {
    const alertTarget = getAppCheckAlertTarget();
    if (!alertTarget.configured) {
      childLogger({ service: "instrumentation" }).warn(
        "[instrumentation] no alert webhook is configured: set APP_CHECK_ALERT_WEBHOOK_URL (or BREACH_ALERT_WEBHOOK_URL) so an App Check quota outage pages someone, and monitor /api/health regardless"
      );
    }
  }
}

/*
 * Next.js calls this for every unhandled request error (route handlers, RSC
 * render, middleware) with the request and span attached. Without it, Sentry
 * only sees boot-time and explicitly captured errors - a thrown route error
 * never reaches the tracker.
 *
 * The raw stack is logged before the Sentry hand-off. On Cloudflare Workers
 * the client is created by `worker.ts`, not by the Node config, so this hook
 * is the path that turns a thrown route error into a Sentry event there. The
 * log line stays cheap and is the fallback when the DSN is unset.
 */
export function onRequestError(
  error: unknown,
  request: unknown,
  context: unknown
): void {
  console.error(
    "[onRequestError]",
    error instanceof Error ? error.stack : error
  );
  Sentry.captureRequestError(
    error as Parameters<typeof Sentry.captureRequestError>[0],
    request as Parameters<typeof Sentry.captureRequestError>[1],
    context as Parameters<typeof Sentry.captureRequestError>[2]
  );
}
