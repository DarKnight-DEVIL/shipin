/**
 * The CORS preflight an inspection-clip upload depends on, as pure functions.
 *
 * `/api/r2/upload-url` mints a presigned PUT and the browser sends the bytes
 * straight to R2. That PUT is a cross-origin XHR, so the bucket has to answer
 * the preflight with the site's origin, `PUT` and `Content-Type`. Nothing in
 * this repository can set that rule — it lives in Cloudflare — so the most the
 * code can do is check it, which is what `scripts/check-r2-cors.mjs` does with
 * these helpers.
 */

/** The preflight request for a probe key under the inspection prefix. */
/**
 * Whether an R2 account id is a smoke-fixture placeholder rather than a real
 * Cloudflare account id.
 *
 * Real Cloudflare account ids are 32-character hex strings; the local smoke
 * fixtures seed non-hex placeholders (e.g. `smoke-account-id`) so that
 * credential-less runs have a value that passes the env shape checks. A
 * placeholder can never reach a real bucket endpoint — Cloudflare's edge
 * rejects the SNI with a TLS handshake failure — so the CORS check cannot
 * mean anything against one and should say so instead of failing.
 */
export function isPlaceholderR2AccountId(accountId) {
  return !/^[0-9a-f]{32}$/i.test(String(accountId));
}

export function preflightRequest({ accountId, bucket, origin }) {
  return {
    url: `https://${accountId}.r2.cloudflarestorage.com/${bucket}/inspection/probe/probe.mp4`,
    init: {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "PUT",
        "Access-Control-Request-Headers": "content-type",
      },
    },
  };
}

function headerOf(headers, name) {
  if (typeof headers?.get === "function") return headers.get(name) ?? "";
  return "";
}

/**
 * Whether a preflight response allows the upload.
 *
 * A missing `access-control-allow-methods` or `-headers` is treated as
 * permissive: R2 returns both, but a proxy in front of a self-hosted
 * S3-compatible store may answer only the origin, and the origin is the part
 * the browser checks first. The origin itself must match exactly, or be `*`.
 */
export function corsVerdict({ status, headers, origin }) {
  const allowOrigin = headerOf(headers, "access-control-allow-origin").trim();

  if (!allowOrigin) {
    return {
      ok: false,
      reason:
        status >= 400
          ? `storage answered ${status} with no CORS headers — the bucket has no rule for this origin, or the origin is not listed`
          : "no access-control-allow-origin header — the bucket probably has no CORS rule",
    };
  }

  if (allowOrigin !== "*" && allowOrigin !== origin) {
    return {
      ok: false,
      reason: `the bucket allows "${allowOrigin}", not "${origin}"`,
    };
  }

  const allowMethods = headerOf(headers, "access-control-allow-methods");
  if (allowMethods && !/\bput\b/i.test(allowMethods)) {
    return {
      ok: false,
      reason: `PUT is not in access-control-allow-methods ("${allowMethods}")`,
    };
  }

  const allowHeaders = headerOf(headers, "access-control-allow-headers");
  if (allowHeaders && !/content-type/i.test(allowHeaders)) {
    return {
      ok: false,
      reason: `Content-Type is not in access-control-allow-headers ("${allowHeaders}")`,
    };
  }

  return { ok: true, reason: "the preflight allows PUT with Content-Type" };
}

/** The rule to paste into Cloudflare when the check fails. */
export function suggestedRule(origin) {
  return [
    "[",
    "  {",
    `    "AllowedOrigins": ["${origin}"],`,
    '    "AllowedMethods": ["PUT"],',
    '    "AllowedHeaders": ["Content-Type"],',
    '    "MaxAgeSeconds": 3600',
    "  }",
    "]",
  ].join("\n");
}
