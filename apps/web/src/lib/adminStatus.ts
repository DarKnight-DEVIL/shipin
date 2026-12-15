/**
 * Admin status view.
 *
 * The public `/api/health` endpoint answers one question — "is this deployment
 * healthy enough to keep serving?" — and it deliberately folds things that are
 * *not* customer-facing problems into `degraded`. The clearest example is the
 * India Post tracking feed: its credentials are still placeholders, so health
 * reports `degraded`, which is right for an operator and wrong for a status
 * page. A customer reading "degraded" would think their parcels are stuck.
 *
 * So this module turns the health payload into labelled rows with a severity
 * that distinguishes "not configured yet" from "broken", and the page renders
 * them for an operator. It is not a status page and does not promise uptime.
 *
 * Kept pure and separate from the page so the classification can be tested
 * without React or a network call.
 */

export type StatusState = "ok" | "warn" | "pending" | "info";

export type StatusRow = {
  label: string;
  value: string;
  state: StatusState;
  /** Why this state, in the operator's terms. */
  detail?: string;
};

/**
 * The subset of `/api/health` this view reads. Kept narrow on purpose: a field
 * that disappears from the endpoint should fail a test here rather than render
 * `undefined` on an operator's screen.
 */
export type HealthPayload = {
  status?: string;
  sentry?: { release?: string; booted?: boolean; sourceMapsEnabled?: boolean };
  redis?: { status?: string };
  appCheck?: {
    enforced?: boolean;
    status?: string;
    rejectionsInvalidToken?: number;
    rejectionsMissingToken?: number;
  };
  errors?: { trackedLast10Min?: number };
  crons?: { degraded?: boolean };
  tracking?: { status?: string };
};

const d = (value: unknown): string =>
  typeof value === "string" && value.length > 0 ? value : "unknown";

export function buildStatusRows(health: HealthPayload): StatusRow[] {
  const rows: StatusRow[] = [];

  const release = health.sentry?.release;
  rows.push({
    label: "Release",
    value: release ? release.slice(0, 8) : "unknown",
    state: release ? "ok" : "warn",
    detail: release
      ? "Commit SHA the Worker reports; compare with the deployed commit."
      : "The Worker is not reporting a release, so a deploy cannot be tied to a build.",
  });

  rows.push({
    label: "Sentry",
    value:
      health.sentry?.booted === true
        ? health.sentry?.sourceMapsEnabled === true
          ? "initialised, source maps uploaded"
          : "initialised, source maps NOT uploaded"
        : "not initialised",
    state:
      health.sentry?.booted !== true
        ? "warn"
        : health.sentry?.sourceMapsEnabled === true
          ? "ok"
          : "warn",
    detail:
      "Without uploaded source maps every production stack trace points at a minified bundle.",
  });

  const redis = health.redis?.status;
  rows.push({
    label: "Redis",
    value: d(redis),
    state: redis === "connected" ? "ok" : "warn",
    detail:
      redis === "connected"
        ? "Rate limits, feature flags and counters are shared across instances."
        : "Falling back to in-memory state: rate limits are per instance and flags fall open.",
  });

  const appCheck = health.appCheck ?? {};
  const rejections =
    (appCheck.rejectionsInvalidToken ?? 0) +
    (appCheck.rejectionsMissingToken ?? 0);
  rows.push({
    label: "App Check",
    value: appCheck.enforced
      ? `enforced, ${rejections} rejection(s)`
      : "not enforced",
    state: appCheck.enforced ? (rejections > 0 ? "warn" : "ok") : "warn",
    detail: appCheck.enforced
      ? rejections > 0
        ? "Requests are failing attestation. Real users can trip this by scoring below the reCAPTCHA threshold."
        : "Attestation is required and nothing is being rejected."
      : "Attestation is off, so the bot-protection gate is inert.",
  });

  const errors = health.errors?.trackedLast10Min ?? 0;
  rows.push({
    label: "Tracked errors (10 min)",
    value: String(errors),
    state: errors === 0 ? "ok" : "warn",
    detail:
      errors === 0
        ? "Nothing reached the error tracker in the last ten minutes."
        : "Something is failing. Check Sentry before anything else on this page.",
  });

  const cronsDegraded = health.crons?.degraded === true;
  rows.push({
    label: "Cron heartbeats",
    value: cronsDegraded ? "stale" : "fresh",
    state: cronsDegraded ? "warn" : "ok",
    detail:
      "Every scheduled job writes a heartbeat; a stale one means payouts, reconciliation or retention is not running.",
  });

  const tracking = health.tracking?.status;
  rows.push({
    label: "Tracking feed",
    value: tracking === "placeholder" ? "placeholder data" : d(tracking),
    // Deliberately not a warning: this is unconfigured, not broken, and it is
    // the reason `/api/health` says `degraded` while nothing is actually wrong.
    state: tracking === "placeholder" ? "pending" : "ok",
    detail:
      tracking === "placeholder"
        ? "India Post credentials are not configured yet, so tracking serves sample statuses. This is the only reason health reports degraded."
        : "Live carrier statuses are being read.",
  });

  const overall = health.status;
  rows.push({
    label: "Health verdict",
    value: d(overall),
    state: overall === "healthy" ? "ok" : "info",
    detail:
      "The same verdict the deploy gate reads. `degraded` is expected while the tracking feed is unconfigured.",
  });

  return rows;
}

/**
 * Fetch the health payload from this deployment.
 *
 * Server-side only. The endpoint is public, but this keeps the dashboard's
 * numbers identical to the ones the deploy gate and the cron watchdog act on,
 * rather than recomputing a second version that can drift.
 */
export async function fetchHealthReport(
  origin: string,
  init?: { fetchImpl?: typeof fetch }
): Promise<{ ok: true; health: HealthPayload } | { ok: false; error: string }> {
  const doFetch = init?.fetchImpl ?? fetch;

  try {
    const response = await doFetch(`${origin}/api/health`, {
      cache: "no-store",
      headers: { accept: "application/json" },
    });

    if (!response.ok) {
      return {
        ok: false,
        error: `Health endpoint answered ${response.status}.`,
      };
    }

    const health = (await response.json()) as HealthPayload;
    return { ok: true, health };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Health endpoint could not be reached.",
    };
  }
}
