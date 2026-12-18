/**
 * Sentry options and redaction shared by every init in this repo.
 *
 * Two places create a Sentry client: `sentryCloudflareOptions.ts` for the
 * Worker entry (`worker.ts`), which wraps the OpenNext output, and
 * `sentry.edge.config.ts` for the edge proxy. The Node server config was
 * removed — importing the Node build of `@sentry/nextjs` put 2.8 MB of dead
 * chunks in the Workers bundle. They must agree on what may leave the process,
 * or the deployment's privacy promise depends on which runtime happened to
 * serve the request.
 *
 * `dataCollection` is the migration guide's exact "preserve the v10 default"
 * block: Sentry v11 flipped the defaults to permissive, so without it the SDK
 * would start copying HTTP bodies, cookies, user info and database query text
 * into events. Do not trim it without re-reading the policy wording.
 */

import { scrubUrl } from "./sentryUrlScrub";

/** Keep the v10 privacy defaults; see the module comment. */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: {
    request: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
    response: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
  },
  // Empty on purpose (no request or response body is ever collected). Typed as
  // an empty tuple so both Sentry option types accept it without a cast.
  httpBodies: [] as [],
  urlQueryParams: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  graphQL: { document: false, variables: false },
};

/** The parts of a Sentry event this module touches. */
export interface SentryEventLike {
  breadcrumbs?: Array<{ data?: Record<string, unknown> }>;
  request?: {
    cookies?: Record<string, string>;
    headers?: Record<string, string>;
    url?: string;
  };
  message?: unknown;
  exception?: { values?: Array<{ value?: string }> };
  tags?: Record<string, unknown>;
}

/**
 * Strip what must never leave the process from one event.
 *
 * - emails and bearer tokens in messages and exception values;
 * - breadcrumb data and the request's cookies whose key looks like a secret;
 * - the Authorization and Cookie headers;
 * - replayable tokens in the URL (the unsubscribe route carries one by design).
 *
 * `requestId` is the structured log's id, so a Sentry issue can be joined to a
 * log line without opening the platform's raw logs. It is optional because the
 * Worker cannot always read the request scope synchronously.
 */
export function redactSentryEvent<T extends SentryEventLike>(
  event: T,
  requestId?: string | null
): T {
  const redact = (text: string) =>
    text
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
      .replace(
        /\bBearer\s+[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
        "Bearer [token]"
      );

  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map((breadcrumb) => ({
      ...breadcrumb,
      data: Object.fromEntries(
        Object.entries(breadcrumb.data ?? {}).filter(
          ([key]) =>
            !/secret|password|token|authorization|cookie|credit|card/i.test(key)
        )
      ),
    }));
  }

  if (event.request?.cookies) {
    event.request.cookies = Object.fromEntries(
      Object.entries(event.request.cookies).filter(
        ([key]) =>
          !/secret|password|token|authorization|cookie|credit|card|_key/i.test(
            key
          )
      )
    );
  }

  if (event.request?.headers) {
    delete event.request.headers["Authorization"];
    delete event.request.headers["Cookie"];
  }

  if (event.request?.url) {
    event.request.url = scrubUrl(event.request.url);
  }

  if (event.message) {
    event.message = redact(String(event.message).slice(0, 500));
  }

  if (event.exception?.values) {
    event.exception.values = event.exception.values.map((value) => ({
      ...value,
      value: value.value
        ? redact(String(value.value).slice(0, 1000))
        : value.value,
    }));
  }

  event.tags = { ...(event.tags ?? {}) };

  if (requestId) event.tags.requestId = requestId;

  return event;
}
