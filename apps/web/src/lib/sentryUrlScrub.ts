/**
 * Redact credential-bearing query parameters from URLs before they reach
 * Sentry.
 *
 * Several routes carry secrets in the query string by design: the email
 * verification link carries Firebase's `oobCode`, the unsubscribe link a
 * signed token. Those URLs end up in error events three ways — the browser
 * SDK's `request.url`, the server SDK's `request.url` for API routes, and
 * navigation breadcrumbs — and a token in a query param is a live credential:
 * anyone who reads the issue (or a replay that captured the URL) could reuse
 * it.
 *
 * Matching is by parameter NAME (case-insensitive) against a denylist of
 * credential-shaped names. The parameter is kept with its value replaced by
 * `[redacted]`, so an issue still shows which parameter was in play. Values
 * of non-matching parameters — and URLs without a query string — pass through
 * unchanged.
 *
 * Edge-safe: string and URLSearchParams only, no Node APIs.
 */

const SENSITIVE_PARAM_NAMES = new Set([
  "token",
  "oobcode",
  "secret",
  "password",
  "sig",
  "signature",
  "access_token",
  "refresh_token",
  "auth",
  "session",
  "apikey",
  "api_key",
  "id_token",
  "uid",
  "key",
  "credential",
  "credentials",
]);

export function scrubUrl(url: string): string {
  const queryStart = url.indexOf("?");
  if (queryStart === -1) return url;

  // A fragment can contain its own query (`#/route?token=...`), and a plain
  // query can be followed by a fragment that must stay untouched.
  const hashStart = url.indexOf("#", queryStart);
  const queryEnd = hashStart === -1 ? url.length : hashStart;
  const query = url.slice(queryStart + 1, queryEnd);
  const params = new URLSearchParams(query);

  let changed = false;
  for (const key of [...params.keys()]) {
    if (SENSITIVE_PARAM_NAMES.has(key.toLowerCase())) {
      params.set(key, "[redacted]");
      changed = true;
    }
  }
  if (!changed) return url;

  return url.slice(0, queryStart + 1) + params.toString() + url.slice(queryEnd);
}
