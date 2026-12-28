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
        request: {
          deny: [
            "forwarded",
            "-ip",
            "remote-",
            "via",
            "-user",
            "cookie",
            "authorization",
            "x-cron-",
            "appcheck",
          ],
        },
        response: {
          deny: [
            "forwarded",
            "-ip",
            "remote-",
            "via",
            "-user",
            "cookie",
            "authorization",
            "x-cron-",
            "appcheck",
          ],
        },
      },
      httpBodies: [],
      urlQueryParams: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      graphQL: { document: false, variables: false },
    },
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
      const queryString = (
        event.request as { query_string?: unknown } | undefined
      )?.query_string;
      if (typeof queryString === "string") {
        (event.request as { query_string?: string }).query_string = scrubUrl(
          "/x?" + queryString
        ).slice(3);
      }

      // Header names arrive lowercase from Fetch; match on the lowercased
      // name so neither spelling can carry a credential into the event.
      if (event.request?.headers) {
        for (const key of Object.keys(event.request.headers)) {
          if (
            [
              "authorization",
              "cookie",
              "set-cookie",
              "x-cron-signature",
              "x-cron-timestamp",
              "x-firebase-appcheck",
            ].includes(key.toLowerCase())
          ) {
            delete event.request.headers[key];
          }
        }
      }

      if (event.breadcrumbs) {
        for (const crumb of event.breadcrumbs) {
          const data = crumb.data as Record<string, unknown> | undefined;
          if (!data) continue;
          for (const [key, value] of Object.entries(data)) {
            if (typeof value === "string") {
              data[key] = scrubUrl(value);
            }
          }
        }
      }

      return event;
    },
  });
}
