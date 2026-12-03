/**
 * Edge-runtime Sentry config.
 *
 * The proxy (`proxy.ts`) runs here, as do middleware-level routes. This init
 * loads fewer integrations than the client because the edge runtime does not
 * support the Node perf hooks some Sentry default integrations depend on.
 */

import * as Sentry from "@sentry/nextjs";

import { scrubUrl } from "@/lib/sentryUrlScrub";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment:
      process.env.VERCEL_ENV === "production"
        ? "production"
        : process.env.VERCEL_ENV === "preview"
          ? "staging"
          : "development",
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE ?? "local",
    // No tracing here yet: the edge runtime cannot reliably support the OpenTelemetry
    // metrics pipeline at 0.1 sample rate without impacting cold starts measurably.
    tracesSampleRate: 0,
    beforeSend(event) {
      if (!event) return null;

      // Same redaction contract as the client config; kept in sync manually.
      const redact = (text: string) =>
        text
          .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
          .replace(
            /\bBearer\s+[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
            "Bearer [token]"
          );

      if (event.message) {
        event.message = redact(String(event.message).slice(0, 500));
      }
      if (event.exception?.values) {
        event.exception.values = event.exception.values.map((v) => ({
          ...v,
          value: v.value ? redact(String(v.value).slice(0, 1000)) : v.value,
        }));
      }

      // Same URL contract as the client and server configs: middleware-level
      // routes can carry signed tokens in the query string.
      if (event.request?.url) {
        event.request.url = scrubUrl(event.request.url);
      }

      return event;
    },
  });
}
