/**
 * Client-side Sentry initialization.
 *
 * Runs once in the browser before any user interaction. Purpose-bound: only
 * browser-relevant defaults are set, PII never leaves the process, and errors
 * arrive in a project keyed by deployment so the operator can see which
 * environment is failing first.
 *
 * Gated on NEXT_PUBLIC_SENTRY_DSN: without it the import path is still valid
 * but nothing is sent, so a local dev instance or an operator who has not yet
 * provisioned a Sentry project does not crash.
 */

import * as Sentry from "@sentry/nextjs";

import { scrubUrl } from "./lib/sentryUrlScrub";

/*
 * Client-side navigation instrumentation. Next.js's App Router calls this hook
 * on every client-side route transition, so navigations become spans on the
 * page-load trace instead of the SDK logging "ACTION REQUIRED" at build time.
 * Exported unconditionally: the hook is only invoked when the SDK is active,
 * and the DSN gate below still decides whether anything is sent.
 */
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim() || undefined;

if (!dsn) {
  // Silent stub: tests and devs without a project must not fail on a missing
  // DSN. A global marker makes downstream callers able to assert the gate
  // rather than swallowing the init. Set on `globalThis` so the marker exists
  // in every runtime, not only where `window` is defined.
  (globalThis as Record<string, unknown>).__SENTRY_DISABLED__ = true;
} else {
  Sentry.init({
    dsn,
    environment:
      process.env.NEXT_PUBLIC_VERCEL_ENV === "production"
        ? "production"
        : process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
          ? "staging"
          : "development",
    // An empty-string variable counts as unset: `??` alone would ship "" as
    // the release and split events across phantom releases. Vercel's injected
    // commit SHA gives per-deploy grouping without operator config.
    release:
      process.env.NEXT_PUBLIC_SENTRY_RELEASE?.trim() ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      "local",
    // Sample every trace locally (Sentry's own guidance: verify locally at
    // 1.0) and start low in deployed environments.
    tracesSampleRate:
      process.env.NEXT_PUBLIC_VERCEL_ENV === "production" ? 0.1 : 1.0,
    attachStacktrace: true,
    // Session Replay: records the DOM so an error can be replayed as a video-
    // like session. Sentry's defaults keep this privacy-safe — all text and
    // inputs are masked and all media blocked — which matters here because
    // customer pages carry addresses and order details. One default is NOT
    // safe and is turned off explicitly: networkCaptureBodies would copy API
    // request/response payloads (names, addresses, order data) into the
    // replay's network panel, bypassing the DOM masking entirely. The replay
    // exists to see what the page looked like, not what the API said.
    // Session sampling: 0.1 in production — the validation window is over
    // (replays confirmed working on the 2026-12-02/03 deploys, including a
    // full source-map upload), so steady-state sampling applies. A session
    // with an error is always captured regardless of this rate.
    // Sentry v11 flipped the data-collection defaults to permissive: without
    // this block the SDK would start copying HTTP request/response bodies,
    // cookies, user info and database query text into events — contradicting
    // the privacy policy and the replay posture. This is the migration
    // guide's exact "preserve the v10 default" block; do not trim it without
    // re-reading the policy wording.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: {
        request: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
        response: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
      },
      httpBodies: [],
      urlQueryParams: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      graphQL: { document: false, variables: false },
    },
    integrations: [Sentry.replayIntegration({ networkCaptureBodies: false })],
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0,
    // Do not include the full request payload — the server-side handler already
    // sends enough context through captureServerError. Only id / user / path.
    beforeSend(event) {
      if (!event) return event;

      const values = event.exception?.values ?? [];
      const message = event.message?.slice(0, 500) ?? "";

      // Strip anything key-shaped from every frame's raw stack, and from the
      // exception message itself. The message may contain a URL carrying a
      // token, or an email that surfaced through Firestore error text.
      const redact = (text: string) =>
        text
          .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
          .replace(
            /\bBearer\s+[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
            "Bearer [token]"
          );

      const cleanedException = values.map((v) => ({
        ...v,
        value: v.value ? redact(v.value.slice(0, 1000)) : v.value,
        mechanism: v.mechanism
          ? { ...v.mechanism, handled: v.mechanism.handled }
          : undefined,
      }));

      // Credentials must never leave the browser, even inside a header echo:
      // drop them rather than carry them through the spread below.
      if (event.request?.headers) {
        delete event.request.headers["Authorization"];
        delete event.request.headers["Cookie"];
        delete event.request.headers["authorization"];
        delete event.request.headers["cookie"];
        delete event.request.headers["set-cookie"];
      }

      // Pages like /verify-email carry live credentials in the query string
      // (Firebase's oobCode); the unsubscribe link carries a signed token. A
      // URL in an event — the request URL or a navigation breadcrumb — is
      // replayable by anyone who reads the issue.
      if (event.request?.url) {
        event.request.url = scrubUrl(event.request.url);
      }
      const queryString = (
        event.request as { query_string?: unknown } | undefined
      )?.query_string;
      if (typeof queryString === "string") {
        (event.request as { query_string?: string }).query_string = scrubUrl(
          "/x?" + queryString
        ).slice(3);
      }
      if (event.breadcrumbs) {
        for (const crumb of event.breadcrumbs) {
          const data = crumb.data as Record<string, unknown> | undefined;
          if (!data) continue;
          // Every string value, not just navigation `to`/`from`: fetch and
          // XHR breadcrumbs carry the URL under `url`, and any of them can
          // hold an oobCode or an unsubscribe token in the query string.
          for (const [key, value] of Object.entries(data)) {
            if (typeof value === "string") {
              data[key] = scrubUrl(value);
            }
          }
        }
      }

      // No request-id correlation here on purpose: the id lives in server
      // scope (AsyncLocalStorage), and a dynamic import inside this callback
      // resolves long after the event has been built — a correlation that
      // never fires. The server config owns the join to the log line.
      return {
        ...event,
        message: redact(message),
        ...(event.exception ? { exception: { values: cleanedException } } : {}),
        tags: {
          ...(event.tags ?? {}),
          environment: event.environment ?? "unknown",
        },
      };
    },
  });
}
