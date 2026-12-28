/**
 * Structured server-error tracking with alerting.
 *
 * The problem this solves: every failure in this app reached an operator the same
 * way — a line in the platform's log viewer, if anyone happened to look. The
 * three that matter most were invisible until a customer complained:
 *
 *   - payment drift: PayPal and Firestore disagree about a charge;
 *   - MFA denylist failures: a revoked admin session may still verify;
 *   - cron failures: the sweep that fixes the first two did not run.
 *
 * Each is captured here as a structured event, deduplicated per fingerprint and
 * pushed to the operator channel, and counted so /api/health can show the last
 * hour without anyone opening a dashboard.
 *
 * No vendor SDK. This deployment previously ran Sentry and removed it; the
 * operator channel is a Discord webhook shared with the App Check and breach
 * alerts. The sink is an adapter (`sendErrorAlert`) so replacing it later is a
 * change in this file only, not at every call site.
 *
 * Two rules, both learned the hard way elsewhere in this codebase:
 *   - capturing an error must never throw. A failure while reporting a failure
 *     turns one broken request into two.
 *   - the alert must never carry a credential. Context is stripped of anything
 *     key-shaped and truncated before it leaves the process.
 */

import "server-only";

import * as Sentry from "@sentry/nextjs/cloudflare";
import { fetchTrustedWebhook } from "./http";
import { childLogger } from "./logger";
import { getSharedRedisClient } from "./redisRateLimiter";
import { stableHash } from "./stableHash";

export type ErrorCategory =
  | "payment-drift"
  | "payment-settlement"
  | "mfa-store"
  | "cron"
  // A notification that exhausted its retry budget and was moved to the
  // dead-letter collection: the payload is preserved, a human is paged.
  | "notification-outbox"
  // A browser exception reported by /api/client-errors. Counted per fingerprint
  // and escalated only on a spike, because one user's ad blocker is not an
  // incident.
  | "client-error"
  | "unhandled";

export type ErrorSeverity = "critical" | "error" | "warning";

export interface CaptureErrorOptions {
  category: ErrorCategory;
  severity?: ErrorSeverity;
  /** Stable machine code, e.g. `PAYPAL_AMOUNT_MISMATCH`. */
  code?: string;
  /** Non-secret context: ids, counts, statuses. */
  context?: Record<string, unknown>;
  /** Overrides the derived fingerprint when one incident has several messages. */
  fingerprint?: string;
}

export interface TrackedErrorEvent {
  category: ErrorCategory;
  severity: ErrorSeverity;
  code: string;
  message: string;
  fingerprint: string;
  context: Record<string, unknown>;
  occurredAt: string;
}

/** One alert per fingerprint per window: an outage must not page 400 times. */
const ALERT_COOLDOWN_SECONDS = 10 * 60;
/** Bucketed at five minutes, two buckets retained: a ten-minute view. */
const BUCKET_MS = 5 * 60 * 1000;
const WINDOW_BUCKETS = 2;
const COUNTER_HASH = "shipin:errors:counts";
const COUNTER_TTL_SECONDS = 30 * 60;
/** Failed alert deliveries, same bucketing as the error counts above. */
const ALERT_FAILURE_HASH = "shipin:errors:alertDeliveries";
const ALERT_FAILURE_TTL_SECONDS = 30 * 60;
const ALERT_TIMEOUT_MS = 5000;
/** Context is bounded: an alert carrying a megabyte is not an alert. */
const MAX_CONTEXT_VALUE = 200;
const MAX_CONTEXT_KEYS = 12;
const MAX_MESSAGE = 500;

const logger = childLogger({ service: "error-tracking" });

/**
 * Keys whose values never belong in an alert.
 *
 * Matched as substrings, case-insensitively: `privateKey`, `authorization`,
 * `idToken`, `appCheckToken`, `clientSecret`, `password`, `cookie`, `card`.
 */
const SECRET_KEY_PATTERN =
  /(secret|token|password|passwd|authorization|cookie|apikey|api_key|private|credential|card|cvv)/i;

/**
 * Replace ids that make otherwise identical failures look distinct.
 *
 * Keeps fingerprints stable across requests: the point of deduplication is that
 * one broken code path alerts once, not once per request id.
 */
export function normaliseMessage(message: string): string {
  return (
    message
      .replace(
        /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
        "<uuid>"
      )
      .replace(/\b[A-Za-z0-9]{20,}\b/g, "<id>")
      // Short ids carry a prefix and a mixed suffix (req_ABC123, user_7f3a). Pure
      // words are left alone: two different failures must not collapse into one
      // incident just because their messages look similar.
      .replace(
        /\b[A-Za-z0-9_-]*[A-Za-z][A-Za-z0-9_-]*[0-9][A-Za-z0-9_-]*\b/g,
        "<id>"
      )
      .replace(/\d+/g, "<n>")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160)
  );
}

/** A stable identity for "this class of failure". */
export function fingerprintFor(
  category: ErrorCategory,
  code: string,
  message: string
): string {
  // Not a security primitive: a bucketing key that has to be identical in every
  // instance. `node:crypto` cannot appear anywhere in this module's graph - the
  // proxy and instrumentation are compiled for the edge runtime too, and the import
  // stops the production build.
  return `${category}:${stableHash(
    `${category}|${code}|${normaliseMessage(message)}`
  )}`;
}

function sanitiseContext(
  context: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!context) return {};

  const out: Record<string, unknown> = {};
  let count = 0;

  for (const [key, value] of Object.entries(context)) {
    if (count >= MAX_CONTEXT_KEYS) break;
    if (SECRET_KEY_PATTERN.test(key)) {
      out[key] = "[redacted]";
      count += 1;
      continue;
    }

    if (value === null || value === undefined) {
      out[key] = null;
    } else if (typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
    } else if (value instanceof Date) {
      out[key] = value.toISOString();
    } else if (typeof value === "string") {
      // Values can quote user input (an error message echoing an email, a URL
      // with a token); the same redaction as the alert text runs on every one.
      out[key] = redactMessageForAlert(value).slice(0, MAX_CONTEXT_VALUE);
    } else if (Array.isArray(value)) {
      out[key] = `[${value.length} items]`;
    } else if (typeof value === "object") {
      out[key] = "[object]";
    } else {
      out[key] = String(value).slice(0, MAX_CONTEXT_VALUE);
    }

    count += 1;
  }

  return out;
}

/** Build the event that gets logged, counted and alerted. Pure, so it is tested. */
export function buildErrorEvent(
  error: unknown,
  options: CaptureErrorOptions
): TrackedErrorEvent {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unknown error";

  const code =
    options.code ??
    (error instanceof Error &&
    typeof (error as { code?: unknown }).code === "string"
      ? (error as unknown as { code: string }).code
      : "UNKNOWN");

  return {
    category: options.category,
    severity: options.severity ?? "error",
    code,
    message: message.slice(0, MAX_MESSAGE),
    fingerprint:
      options.fingerprint ?? fingerprintFor(options.category, code, message),
    context: sanitiseContext(options.context),
    occurredAt: new Date().toISOString(),
  };
}

// --- operator channel ------------------------------------------------------

/**
 * The webhook an alert goes to.
 *
 * Read from `process.env` rather than `serverEnv`, like the App Check alert: the
 * env module is stubbed in tests and an alert that silently becomes a no-op there
 * is worse than one that is not configured at all.
 */
export function resolveErrorAlertWebhook(): string | null {
  const dedicated = process.env.ERROR_ALERT_WEBHOOK_URL?.trim();
  if (dedicated) return dedicated;

  const alert = process.env.ALERT_WEBHOOK_URL?.trim();
  if (alert) return alert;

  // The App Check channel is already wired to the operator's Discord in this
  // deployment. Falling back to it means error tracking works the day it ships,
  // instead of staying silent until someone adds a fourth variable.
  const appCheck = process.env.APP_CHECK_ALERT_WEBHOOK_URL?.trim();
  if (appCheck) return appCheck;

  const breach = process.env.BREACH_ALERT_WEBHOOK_URL?.trim();
  return breach || null;
}

export interface ErrorAlertPayload {
  content: string;
  embeds: Array<{
    title: string;
    description: string;
    color: number;
    fields: Array<{ name: string; value: string; inline?: boolean }>;
    timestamp: string;
  }>;
}

const SEVERITY_COLOR: Record<ErrorSeverity, number> = {
  critical: 0xd93025,
  error: 0xff6b1a,
  warning: 0xf2c744,
};

const CATEGORY_TITLE: Record<ErrorCategory, string> = {
  "payment-drift": "Payment drift needs a human",
  "payment-settlement": "A captured payment could not be settled",
  "mfa-store": "MFA revocation store failed",
  cron: "A scheduled job failed",
  "notification-outbox": "A notification could not be delivered",
  "client-error": "A browser error keeps happening",
  unhandled: "Unhandled server error",
};

/**
 * Redact person-identifying and credential-shaped substrings from a message
 * before it leaves the process for the operator's Discord webhook.
 *
 * Unlike `normaliseMessage` — which erases every id and number so that
 * fingerprints stay stable — this keeps numbers and order ids readable (a
 * human is diagnosing from this text) and removes only what identifies a
 * person or authenticates something: email addresses, phone numbers and
 * bearer/JWT-shaped tokens. Raw error text can quote user input (a Firestore
 * or fetch error echoing an email, a URL carrying a token), and Discord is a
 * third party.
 */
export function redactMessageForAlert(message: string): string {
  return (
    message
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
      // E.164 (+countrycode…) or the grouped local shape 123-456-7890 /
      // 123 456 7890. Plain digit runs (timestamps, amounts, order numbers) are
      // left alone: they are diagnostic, not identifying.
      .replace(/\+\d{7,15}/g, "[phone]")
      .replace(/\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/g, "[phone]")
      .replace(
        /\b(?:Bearer\s+)?[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
        "[token]"
      )
      .replace(/\bBearer\s+\S+/gi, "Bearer [token]")
      // A URL echoed in an error message carries live credentials in its query
      // (Firebase oobCode, the unsubscribe token, API keys).
      .replace(
        /([?&](?:oobcode|token|uid|api_key|apikey|id_token|secret|password)=)[^&\s"']*/gi,
        "$1[redacted]"
      )
  );
}

/** The Discord message for one event. */
export function buildErrorAlertPayload(
  event: TrackedErrorEvent
): ErrorAlertPayload {
  const fields: ErrorAlertPayload["embeds"][number]["fields"] = [
    { name: "Code", value: `\`${event.code}\``, inline: true },
    { name: "Severity", value: event.severity, inline: true },
    { name: "Category", value: event.category, inline: true },
  ];

  const contextLines = Object.entries(event.context)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => `${key}: ${String(value)}`);

  if (contextLines.length > 0) {
    fields.push({
      name: "Context",
      value: contextLines.join("\n").slice(0, 1000),
    });
  }

  return {
    content: `${CATEGORY_TITLE[event.category]} (${event.fingerprint})`,
    embeds: [
      {
        title: CATEGORY_TITLE[event.category],
        description: redactMessageForAlert(event.message).slice(0, 1500),
        color: SEVERITY_COLOR[event.severity],
        fields,
        timestamp: event.occurredAt,
      },
    ],
  };
}

/** Test hook: replace the transport. */
let sendAlert: (
  payload: ErrorAlertPayload,
  url: string
) => Promise<void> = async (payload, url) => {
  // A slow webhook must not hold the request open: this is fire-and-forget
  // reporting, and the error path is already expensive.
  await fetchTrustedWebhook(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
    ALERT_TIMEOUT_MS
  );
};

export function setErrorAlertSenderForTests(
  sender: (payload: ErrorAlertPayload, url: string) => Promise<void>
): void {
  sendAlert = sender;
}

/**
 * Record a failed alert delivery.
 *
 * A webhook URL that stopped accepting posts is otherwise invisible: the
 * alert path is fire-and-forget by design, the failure only reaches the logs,
 * and health would keep reporting `healthy` while the paging channel is
 * dead. The counter gives /api/health the same bucketed view the error
 * counts get, so a dead or flapping webhook degrades the deployment like any
 * other broken signal.
 */
export async function recordAlertDeliveryFailure(
  now = Date.now()
): Promise<void> {
  const bucket = currentBucket(now);

  localAlertFailures.set(bucket, 1 + (localAlertFailures.get(bucket) ?? 0));

  const client = getSharedRedisClient();
  if (!client) return;

  try {
    await client.hincrby(ALERT_FAILURE_HASH, String(bucket), 1);
    await client.expire(ALERT_FAILURE_HASH, ALERT_FAILURE_TTL_SECONDS);
  } catch (error) {
    // Counting is best-effort; never mask the delivery failure itself.
    logger.warn("Could not record an alert delivery failure", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export interface AlertDeliveryStatus {
  webhookConfigured: boolean;
  recentFailures: number;
}

/** Alert-delivery health for /api/health, over the same window as the counts. */
export async function readAlertDeliveryStatus(
  now = Date.now()
): Promise<AlertDeliveryStatus> {
  const oldest = currentBucket(now) - (WINDOW_BUCKETS - 1);
  let recentFailures = 0;

  const tally = (field: string, raw: unknown) => {
    const bucket = Number(field);
    if (Number.isNaN(bucket) || bucket < oldest) return;
    recentFailures += Number(raw) || 0;
  };

  for (const [bucket, count] of localAlertFailures)
    tally(String(bucket), count);

  const client = getSharedRedisClient();
  if (client) {
    try {
      const stored = await client.hgetall(ALERT_FAILURE_HASH);
      if (stored)
        for (const [field, raw] of Object.entries(stored)) tally(field, raw);
    } catch (error) {
      logger.warn("Could not read alert delivery failures", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    webhookConfigured: resolveErrorAlertWebhook() !== null,
    recentFailures,
  };
}

// --- counting --------------------------------------------------------------

const localCounts = new Map<string, number>();
/** Fingerprints already alerted on this instance, when there is no shared store. */
const localAlerted = new Map<string, number>();
/** Failed alert deliveries on this instance, when there is no shared store. */
const localAlertFailures = new Map<number, number>();

function currentBucket(now = Date.now()): number {
  return Math.floor(now / BUCKET_MS);
}

function localKey(bucket: number, kind: string, rest: string) {
  return `${bucket}:${kind}:${rest}`;
}

async function recordCount(event: TrackedErrorEvent): Promise<void> {
  const bucket = currentBucket();
  const field = `${bucket}:${event.category}:${event.severity}`;
  const codeField = `${bucket}:code:${event.code}`;

  localCounts.set(
    localKey(bucket, event.category, event.severity),
    1 + (localCounts.get(localKey(bucket, event.category, event.severity)) ?? 0)
  );
  localCounts.set(
    localKey(bucket, "code", event.code),
    1 + (localCounts.get(localKey(bucket, "code", event.code)) ?? 0)
  );

  const client = getSharedRedisClient();
  if (!client) return;

  try {
    await client.hincrby(COUNTER_HASH, field, 1);
    await client.hincrby(COUNTER_HASH, codeField, 1);
    await client.expire(COUNTER_HASH, COUNTER_TTL_SECONDS);
  } catch (error) {
    // Counting is best-effort; the alert below is not.
    logger.warn("Could not record an error count", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export interface ErrorCountStatus {
  recent: number;
  byCategory: Record<string, number>;
  bySeverity: Record<string, number>;
  /** Per machine code — what the error-watch thresholds are read from. */
  byCode: Record<string, number>;
}

function tallyInto(
  fields: Iterable<[string, unknown]>,
  oldest: number
): ErrorCountStatus {
  const byCategory: Record<string, number> = {};
  const bySeverity: Record<string, number> = {};
  const byCode: Record<string, number> = {};
  let recent = 0;

  const tally = (field: string, raw: unknown) => {
    const [bucket, kind, rest] = field.split(":");
    if (Number(bucket) < oldest) return;

    const count = Number(raw) || 0;
    if (kind === "code") {
      // `${bucket}:code:${CODE}` — the machine code, for threshold checks. The
      // same event is also counted under its category, so it must not add to
      // `recent` again.
      if (rest) byCode[rest] = (byCode[rest] ?? 0) + count;
    } else {
      recent += count;
      if (kind) byCategory[kind] = (byCategory[kind] ?? 0) + count;
      if (rest) bySeverity[rest] = (bySeverity[rest] ?? 0) + count;
    }
  };

  for (const [field, raw] of fields) tally(field, raw);
  return { recent, byCategory, bySeverity, byCode };
}

/**
 * The ten-minute view across instances, from the shared store with this
 * instance's local counts as a fallback when Redis is unavailable — right for
 * `/api/health`, where a degraded probe should still say what it saw.
 */
export async function readErrorCounts(now?: number): Promise<ErrorCountStatus>;

/**
 * The same view, but `null` when the shared store could not be read.
 *
 * The error-watch cron must not fall back to one instance's local counts: a
 * count that cannot be read is indistinguishable from an empty one, and
 * reporting "no breaches" on an unreadable store would hide exactly the
 * outage the watch exists for.
 */
export async function readErrorCounts(
  now: number | undefined,
  options: { sharedOnly: true }
): Promise<ErrorCountStatus | null>;

export async function readErrorCounts(
  now: number = Date.now(),
  options: { sharedOnly?: boolean } = {}
): Promise<ErrorCountStatus | null> {
  const oldest = currentBucket(now) - (WINDOW_BUCKETS - 1);

  const client = getSharedRedisClient();
  if (client) {
    try {
      const stored =
        await client.hgetall<Record<string, unknown>>(COUNTER_HASH);
      return tallyInto(Object.entries(stored ?? {}), oldest);
    } catch (error) {
      logger.warn("Could not read error counts from the shared store", {
        error: error instanceof Error ? error.message : String(error),
      });
      if (options.sharedOnly) return null;
    }
  } else if (options.sharedOnly) {
    return null;
  }

  return tallyInto(localCounts, oldest);
}

/** Test hook. */
export function resetErrorTrackingForTests(): void {
  localCounts.clear();
  localAlerted.clear();
  localAlertFailures.clear();
  sendAlert = async () => {};
}

// --- capture ---------------------------------------------------------------

async function claimAlertSlot(fingerprint: string): Promise<boolean> {
  const client = getSharedRedisClient();

  if (!client) {
    // No shared store: dedupe per instance. Weaker across instances, but a
    // deployment without a store must not page once per occurrence either.
    const now = Date.now();
    const until = localAlerted.get(fingerprint);

    if (until && until > now) return false;

    localAlerted.set(fingerprint, now + ALERT_COOLDOWN_SECONDS * 1000);
    return true;
  }

  try {
    const result = await client.set(
      `shipin:errors:alerted:${fingerprint}`,
      "1",
      {
        nx: true,
        ex: ALERT_COOLDOWN_SECONDS,
      }
    );
    return result !== null && result !== undefined;
  } catch {
    // Without the store, an alert is better duplicated than dropped.
    return true;
  }
}

/** Sentry's levels for the severities this module uses. */
const SENTRY_LEVEL: Record<ErrorSeverity, "fatal" | "error" | "warning"> = {
  critical: "fatal",
  error: "error",
  warning: "warning",
};

/**
 * Send one tracked event to Sentry as well as to the operator channel.
 *
 * The webhook is a page: one line with a code and a message, deduplicated per
 * window. Sentry is the trace system: the stack, the release, and grouping that
 * survives across deployments. Payment drift, a failed cron sweep and an MFA
 * store outage are exactly the failures a human has to diagnose from a stack,
 * so sending them only to chat meant the first question of every incident —
 * where in the code — had no answer.
 *
 * The event fingerprint becomes the Sentry fingerprint, so one broken code path
 * is one Sentry issue rather than one per occurrence, and the same identity the
 * webhook dedupes on is the one grouping fixes itself around.
 *
 * Never throws: this runs on error paths (see the module rules).
 */
async function reportToSentry(
  error: unknown,
  event: TrackedErrorEvent
): Promise<void> {
  try {
    // Use the same Cloudflare adapter as worker.ts uses via Sentry.withSentry.
    // This ensures the release, dsnFingerprint, and source maps all resolve from
    // the single Sentry client that the Worker entry point creates per request.
    Sentry.captureException(error, {
      level: SENTRY_LEVEL[event.severity],
      fingerprint: [event.fingerprint],
      tags: {
        category: event.category,
        code: event.code,
        severity: event.severity,
      },
      extra: { ...event.context, occurredAt: event.occurredAt },
    });
  } catch (captureError) {
    // A disabled or misconfigured SDK must not turn one broken request into two.
    logger.warn("Could not send an error to Sentry", {
      error:
        captureError instanceof Error
          ? captureError.message
          : String(captureError),
    });
  }
}

/**
 * Track one failure: log it structured, count it, report it to Sentry, and page
 * once per window.
 *
 * Never throws. It is called from error paths — an MFA store outage, a failed
 * settlement, a cron job that could not run — and a reporter that throws would
 * convert each of those into an unhandled rejection.
 */
export async function captureServerError(
  error: unknown,
  options: CaptureErrorOptions
): Promise<void> {
  try {
    const event = buildErrorEvent(error, options);

    logger.error(
      `[${event.category}] ${redactMessageForAlert(event.message)}`,
      {
        code: event.code,
        severity: event.severity,
        fingerprint: event.fingerprint,
        ...event.context,
      }
    );

    await recordCount(event);

    // Before the webhook check: a deployment with no alert channel still has a
    // Sentry DSN, and losing the stack because chat is unconfigured would be the
    // same silent gap in a different place.
    await reportToSentry(error, event);

    const webhook = resolveErrorAlertWebhook();
    if (!webhook) return;

    if (!(await claimAlertSlot(event.fingerprint))) return;

    void sendAlert(buildErrorAlertPayload(event), webhook).catch(
      (sendError) => {
        logger.warn("Could not deliver an error alert", {
          error:
            sendError instanceof Error ? sendError.message : String(sendError),
        });
        // Best effort: the counter itself must not throw out of this path.
        return recordAlertDeliveryFailure().catch(() => {});
      }
    );
  } catch (captureError) {
    // Reporting must never be the thing that breaks a request.
    logger.warn("Error tracking itself failed", {
      error:
        captureError instanceof Error
          ? captureError.message
          : String(captureError),
    });
  }
}
