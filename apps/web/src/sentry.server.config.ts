/**
 * Server-runtime Sentry initialization.
 *
 * Called from `instrumentation.register` once per Node process, before any
 * request is served. Only runs when `SENTRY_DSN` is set — a missing DSN is a
 * no-op, not a crash: the Discord pipeline already covers paging in that state.
 *
 * Loads:
 *   - `@sentry/nextjs` built-in integrations (fetch, node) so HTTP calls and
 *     unhandled rejections surface automatically.
 *   - One custom integration that attaches the request id so a Sentry issue
 *     can be joined to a log line without leaving the tracker.
 */

import * as Sentry from "@sentry/nextjs";
import { createHash } from "node:crypto";

import { currentRequestId } from "@/lib/requestContext";
import {
  SENTRY_DATA_COLLECTION,
  redactSentryEvent,
} from "@/lib/sentryEventRedaction";

const dsn = process.env.SENTRY_DSN;

/*
 * Boot diagnostics for /api/health. `configured` alone cannot distinguish
 * "init ran" from "a variable exists" — a mistyped DSN pasted into a hosting
 * dashboard would pass that check while every event silently fails to send.
 * The fingerprint (first 8 hex of a SHA-256) is comparable against the
 * known-good value without exposing the DSN itself.
 */
declare global {
  // `var` (not `let`/`const`) keeps this global declaration valid under all
  // TS targets.
  var __SHIPIN_SENTRY_BOOT__:
    { initialized: boolean; dsnFingerprint: string } | undefined;
}

const dsnFingerprint = dsn
  ? createHash("sha256").update(dsn).digest("hex").slice(0, 8)
  : "";

globalThis.__SHIPIN_SENTRY_BOOT__ = { initialized: false, dsnFingerprint };

if (!dsn) {
  // Left explicitly silent: instrumentation.test.ts asserts this branch so the
  // health report keeps reporting the absence rather than guessing.
  Sentry.init({ dsn: "", enabled: false });
} else {
  Sentry.init({
    dsn,
    environment:
      process.env.VERCEL_ENV === "production"
        ? "production"
        : process.env.VERCEL_ENV === "preview"
          ? "staging"
          : "development",
    release:
      process.env.SENTRY_RELEASE ??
      process.env.NEXT_PUBLIC_SENTRY_RELEASE ??
      // Vercel injects the deploy's commit SHA at runtime: without an
      // operator-set release, events still group per deployment instead of
      // collapsing into the meaningless "local".
      process.env.VERCEL_GIT_COMMIT_SHA ??
      "local",
    // Sample everything locally so a verification trace always arrives; start
    // low (0.1) in deployed environments for cost control.
    tracesSampleRate: process.env.VERCEL_ENV === "production" ? 0.1 : 1.0,
    // Next 16 builds with Turbopack, and Sentry's Turbopack path performs no
    // build-time wrapping: autoInstrumentServerFunctions and
    // autoInstrumentAppDirectory are no-ops, so framework-level request spans
    // never exist. The http integration fills that gap from the other side —
    // it subscribes to Node's native diagnostics channels (no loader hook,
    // no wrapping) and creates an incoming-request span per request. Passing
    // it explicitly also documents why it is here; Sentry dedupes by name if
    // a default ever re-includes it.
    // Sentry v11 flipped the data-collection defaults to permissive: without
    // this block the SDK would start copying HTTP request/response bodies,
    // cookies, user info and database query text into events — contradicting
    // the privacy policy and the replay posture. This is the migration
    // guide's exact "preserve the v10 default" block; do not trim it without
    // re-reading the policy wording.
    // Shared with the Worker entry; see `lib/sentryEventRedaction.ts`.
    dataCollection: SENTRY_DATA_COLLECTION,
    integrations: [Sentry.httpIntegration()],
    // Profiling stays off. Sentry v11 removed `profilesSampleRate`; session
    // profiling now defaults to `profileSessionSampleRate: 0` and needs the
    // profiler integration installed, which it is not. Skip it until someone
    // measures its cost — the CPU overhead of profiling on every Lambda
    // invocation is worth deferring until we have a baseline.
    beforeSend(event) {
      if (!event) return null;

      /*
       * The redaction contract lives in `lib/sentryEventRedaction.ts`, shared
       * with the Worker entry: the deployment's privacy promise must not depend
       * on which runtime served the request. The request id joins a Sentry issue
       * to the structured log line for the same request; `currentRequestId`
       * reads the open AsyncLocalStorage scope synchronously, and inside
       * beforeSend that scope is still live.
       */
      return redactSentryEvent(event, currentRequestId() ?? "none");
    },
  });
}

// Set only when this module fully evaluated: if /api/health reports the boot
// object as undefined, the config never ran (import failed, or instrumentation
// did not load) — a different failure than a wrong DSN.
globalThis.__SHIPIN_SENTRY_BOOT__!.initialized = true;
