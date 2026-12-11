/**
 * Sentry options for the Cloudflare Worker entry.
 *
 * On Workers the client is created per request by `withSentry`, not by
 * `Sentry.init` at module scope: the DSN lives in the environment, which only
 * exists inside the handler. These options therefore read from that environment
 * object and reuse the same redaction contract as the Node server config
 * (`lib/sentryEventRedaction.ts`), so the deployment's privacy promise does not
 * depend on which runtime served the request.
 *
 * Loaded by `worker.ts` through the Worker bundler, and by
 * `sentryCloudflareOptions.test.ts` in vitest. Keep it free of `@/` aliases:
 * the Worker bundler resolves the file relative to the entry.
 */

import { createHash } from "node:crypto";

import type { CloudflareOptions } from "@sentry/nextjs/cloudflare";

import {
  SENTRY_DATA_COLLECTION,
  redactSentryEvent,
} from "./lib/sentryEventRedaction";

/** The Worker's `env` as this module reads it. */
export interface SentryWorkerEnv {
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  SENTRY_TRACES_SAMPLE_RATE?: string;
  NODE_ENV?: string;
}



/** First 8 hex of a SHA-256, comparable without exposing the DSN itself. */
export function dsnFingerprint(dsn: string | undefined): string {
  const trimmed = dsn?.trim();
  if (!trimmed) return "";

  return createHash("sha256").update(trimmed).digest("hex").slice(0, 8);
}

/**
 * Build the Worker's Sentry options from its environment.
 *
 * An absent DSN disables the client rather than failing: `/api/health` reports
 * `sentry.initialized: false` in that state, and the Discord alert path from
 * `lib/errorTracking.ts` still pages a human. Tracing starts at 0.1 in
 * production and can be overridden with `SENTRY_TRACES_SAMPLE_RATE`.
 */
/**
 * Typed as Sentry's own `CloudflareOptions` on purpose: the SDK checks this
 * object at `withSentry`, and a hand-written shape that looked right but missed
 * a field would only surface at runtime, inside the Worker.
 */
export function cloudflareSentryOptions(
  env: SentryWorkerEnv
): CloudflareOptions {
  const dsn = env.SENTRY_DSN?.trim() ?? "";
  const configuredRate = Number(env.SENTRY_TRACES_SAMPLE_RATE);

  return {
    dsn,
    enabled: Boolean(dsn),
    environment:
      env.SENTRY_ENVIRONMENT ??
      (env.NODE_ENV === "production" ? "production" : "development"),
    // `||`, not `??`: an empty value from `--var SENTRY_RELEASE:` must not
    // become an empty release name; fall back to `local` like the client.
    release: env.SENTRY_RELEASE?.trim() || "local",
    tracesSampleRate:
      env.SENTRY_TRACES_SAMPLE_RATE && Number.isFinite(configuredRate)
        ? configuredRate
        : 0.1,
    dataCollection: SENTRY_DATA_COLLECTION,
    // The parameter is contextually typed from `CloudflareOptions`, so the
    // shared redaction runs on the SDK's own event type rather than a copy of it.
    beforeSend: (event) => redactSentryEvent(event),
  };
}
