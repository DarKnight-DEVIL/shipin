/**
 * Deployment signals, read in-process.
 *
 * `/api/health` remains the single derivation of "is this deployment healthy",
 * and it stays that way. These status pages used to read it over HTTP with a
 * fetch to their own origin — which does not work from a Worker to its own
 * hostname, so both pages silently rendered their unavailable fallback while
 * every test and the build passed. Reading the same sources directly removes
 * that hop.
 *
 * Each expression is copied from `api/health/route.ts` field for field: same
 * helpers, same `isProduction` branches, same wording. The degraded verdict
 * itself is shared with `/api/health` through `lib/deploymentStatus.ts`, so the
 * public status page cannot report `healthy` while the health endpoint says
 * degraded; keep the input gathering in step with the route.
 */

import { isProduction, serverEnv } from "@/config/env";
import { getIndiaPostStatus } from "@/features/shipments/carriers";
import { getAppCheckStatus } from "@/lib/appCheck";
import { readAppCheckRejections } from "@/lib/appCheckMetrics";
import { readCronFreshness } from "@/lib/cronHeartbeat";
import { isDeploymentDegraded } from "@/lib/deploymentStatus";
import { readErrorCounts } from "@/lib/errorTracking";
import { logger } from "@/lib/logger";
import { mfaDenylistStatus } from "@/lib/mfaDenylist";
import { readOutboundRejections } from "@/lib/outboundMetrics";
import {
  apiRateLimiter,
  loginRateLimiter,
  strictRateLimiter,
  webRateLimiter,
} from "@/lib/rateLimiter";
import {
  getRateLimitStoreStatus,
  isRateLimitingDisabled,
  RATE_LIMIT_ERROR_WINDOW_MS,
} from "@/lib/redisRateLimiter";

import type { HealthPayload } from "./adminStatus";

type SentryBoot = { initialized: boolean; dsnFingerprint?: string };

export type SignalInputs = {
  redisConfigured: boolean;
  appCheckEnforced: boolean;
  appCheckStatus: string;
  rejectionsInvalid: number;
  rejectionsMissing: number;
  trackedErrorsRecent: number;
  cronsUnavailable: boolean;
  staleCronCount: number;
  indiaPostConfigured: boolean;
  sentryBooted: boolean;
  sentrySourceMapsEnabled: boolean;
  sentryConfigured: boolean;
  release: string;
  // The remaining degraded inputs `/api/health` folds in. Kept on the same
  // input object so both surfaces run one formula (`isDeploymentDegraded`).
  missingSharedStore: boolean;
  hasRecentErrors: boolean;
  trackingPlaceholder: boolean;
  appCheckSpike: boolean;
  outboundSpike: boolean;
  rateLimitingDisabled: boolean;
  mfaDenylistDegraded: boolean;
};

/**
 * Pure mapping from gathered signals to the payload shape the pages consume.
 *
 * Split from the gathering so the branches that matter — production vs local
 * wording, unconfigured vs live feed, stale cron vs unreadable heartbeat — can be
 * tested without a Firestore or Redis connection.
 */
export function composeSignals(input: SignalInputs): HealthPayload {
  const cronsDegraded = input.cronsUnavailable || input.staleCronCount > 0;

  return {
    status: isDeploymentDegraded({
      missingSharedStore: input.missingSharedStore,
      hasRecentErrors: input.hasRecentErrors,
      appCheckBroken: input.appCheckStatus === "misconfigured",
      trackingPlaceholder: input.trackingPlaceholder,
      appCheckSpike: input.appCheckSpike,
      outboundSpike: input.outboundSpike,
      rateLimitingDisabled: input.rateLimitingDisabled,
      cronsDegraded,
      mfaDenylistDegraded: input.mfaDenylistDegraded,
    })
      ? "degraded"
      : "healthy",
    redis: {
      status: input.redisConfigured
        ? "connected"
        : isProduction
          ? "missing"
          : "fallback (in-memory, development only)",
    },
    appCheck: {
      enforced: input.appCheckEnforced,
      status: input.appCheckStatus,
      rejectionsInvalidToken: input.rejectionsInvalid,
      rejectionsMissingToken: input.rejectionsMissing,
    },
    errors: { trackedLast10Min: input.trackedErrorsRecent },
    crons: { degraded: cronsDegraded },
    tracking: {
      status: input.indiaPostConfigured
        ? "india-post"
        : isProduction
          ? "placeholder"
          : "placeholder (development only)",
    },
    sentry: {
      configured: input.sentryConfigured,
      release: input.release,
      booted: input.sentryBooted,
      sourceMapsEnabled: input.sentrySourceMapsEnabled,
    },
  };
}

const UNKNOWN_INPUTS: SignalInputs = {
  redisConfigured: false,
  appCheckEnforced: false,
  appCheckStatus: "unknown",
  rejectionsInvalid: 0,
  rejectionsMissing: 0,
  trackedErrorsRecent: 0,
  cronsUnavailable: true,
  staleCronCount: 0,
  indiaPostConfigured: false,
  sentryBooted: false,
  sentrySourceMapsEnabled: false,
  sentryConfigured: false,
  release: "local",
  // Pessimistic in the fallback: an unreadable deployment is degraded.
  missingSharedStore: true,
  hasRecentErrors: false,
  trackingPlaceholder: true,
  appCheckSpike: false,
  outboundSpike: false,
  rateLimitingDisabled: false,
  mfaDenylistDegraded: true,
};

export async function readDeploymentSignals(): Promise<HealthPayload> {
  try {
    const { configured: redisConfigured, degraded: missingSharedStore } =
      getRateLimitStoreStatus();
    const { enforced: appCheckEnforced, status: appCheckStatus } =
      getAppCheckStatus();
    const appCheckRejections = await readAppCheckRejections();
    const outboundRejections = await readOutboundRejections();
    const errorCounts = await readErrorCounts();
    const cronFreshness = await readCronFreshness();
    const { configured: indiaPostConfigured, degraded: trackingPlaceholder } =
      getIndiaPostStatus();
    const mfaDenylist = mfaDenylistStatus();

    const cutoff = Date.now() - RATE_LIMIT_ERROR_WINDOW_MS;
    const limiterErrors = await Promise.all(
      [webRateLimiter, apiRateLimiter, strictRateLimiter, loginRateLimiter].map(
        (limiter) => limiter.getErrorCounts(cutoff)
      )
    );
    const hasRecentErrors = limiterErrors.some((rows) =>
      rows.some((entry) => entry.errors > 0)
    );

    const boot = (globalThis as { __SHIPIN_SENTRY_BOOT__?: SentryBoot })
      .__SHIPIN_SENTRY_BOOT__;

    // Same fallback chain as the endpoint, minus the Vercel variable this no
    // longer deploys behind.
    const release =
      process.env.SENTRY_RELEASE?.trim() ||
      process.env.NEXT_PUBLIC_SENTRY_RELEASE?.trim() ||
      "local";

    return composeSignals({
      redisConfigured,
      appCheckEnforced,
      appCheckStatus,
      rejectionsInvalid: appCheckRejections.invalid,
      rejectionsMissing: appCheckRejections.missing,
      trackedErrorsRecent: errorCounts.recent,
      cronsUnavailable: cronFreshness.unavailable,
      staleCronCount: cronFreshness.stale.length,
      indiaPostConfigured,
      sentryBooted: boot?.initialized ?? false,
      sentrySourceMapsEnabled:
        process.env.NEXT_PUBLIC_SENTRY_SOURCE_MAPS_ENABLED === "1",
      sentryConfigured: Boolean(serverEnv.SENTRY_DSN),
      release,
      missingSharedStore,
      hasRecentErrors,
      trackingPlaceholder,
      appCheckSpike: appCheckRejections.spike,
      outboundSpike: outboundRejections.spike,
      rateLimitingDisabled: isProduction && isRateLimitingDisabled(),
      mfaDenylistDegraded: mfaDenylist.degraded,
    });
  } catch (error) {
    // A status page that throws is worse than one that says it could not tell,
    // and the unknown shape is deliberately pessimistic rather than inventing an
    // all-clear. It must not be silent, though: the first version of this swallowed
    // the failure and the pages rendered the fallback looking plausible.
    logger.error("deployment-signals: read failed", {
      code: "DEPLOYMENT_SIGNALS_FAILED",
      message: error instanceof Error ? error.message : String(error),
      name: error instanceof Error ? error.name : "unknown",
    });
    return composeSignals(UNKNOWN_INPUTS);
  }
}
