/**
 * CORS configuration for ShipIN.
 *
 * Next.js API routes do not use Express, so `cors` package is not
 * applicable. Instead, this module provides:
 *
 *   1. getCorsHeaders — headers for API route handlers that can't use
 *      the `headers()` export (e.g. when computing in the handler).
 *   2. isAllowedOrigin — helper to validate origins.
 *
 * Every API route in this app is same-origin and authenticated, so there
 * is no allowlist of "public" routes here: cross-origin access is decided
 * solely by the origin check, and authorization is enforced per route.
 */

/**
 * Origins that are not deployment-specific.
 *
 * The deployment's own origin is deliberately NOT hard-coded: it is read from
 * APP_URL / NEXT_PUBLIC_APP_URL at runtime, so moving the app to a new domain
 * is a configuration change rather than a code change. The Firebase Hosting
 * aliases are derived from the Firebase project id for the same reason — a
 * hard-coded project id goes stale the day the project is renamed. Local
 * development is fixed because it is, by definition, local.
 */
/**
 * Firebase Hosting serves every project at <project>.web.app and
 * <project>.firebaseapp.com; both are accepted so the aliases keep working
 * after a rename.
 */
function firebaseHostingOrigins(): string[] {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();

  if (!projectId) return [];

  return [
    `https://${projectId}.web.app`,
    `https://${projectId}.firebaseapp.com`,
  ];
}

/**
 * Parse a comma-separated origin list from the environment.
 *
 * Entries are normalized to a bare origin: a deployment usually sets
 * NEXT_PUBLIC_APP_URL with a path or a trailing slash, and comparing
 * `https://app.example.com/login` against an `Origin` header would never
 * match.
 */
function parseOriginList(value: string | undefined): string[] {
  if (!value) return [];

  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      try {
        return new URL(entry).origin.toLowerCase();
      } catch {
        return entry.toLowerCase().replace(/\/+$/, "");
      }
    });
}

/**
 * The origins this deployment declares for itself.
 *
 * APP_URL is the canonical deployment origin (the same value WebAuthn uses);
 * NEXT_PUBLIC_APP_URL is included because it is available in the browser
 * bundle and is sometimes the only one set on a preview build.
 */
function appOrigins(): string[] {
  return [
    ...parseOriginList(process.env.APP_URL),
    ...parseOriginList(process.env.NEXT_PUBLIC_APP_URL),
  ];
}

/**
 * Origins belonging to the deployment this process is running on.
 *
 * Preview deployments get a generated hostname that cannot be known ahead of
 * time, so a preview build's own pages were rejected by the origin check: the
 * browser sends `Origin` even on same-origin POSTs, and sign-in failed with
 * CORS_ORIGIN_NOT_ALLOWED.
 *
 * Vercel injects its hosts as system environment variables, so the exact
 * deployment origin is derived instead of guessed. Cloudflare does not inject
 * one, so a Workers deployment sets `DEPLOYMENT_URL` (see DEPLOYMENT.md).
 * Wildcarding `*.vercel.app` or `*.workers.dev` would accept every unrelated
 * project hosted there, which is not needed to fix preview sign-in.
 */
function deploymentOrigins(): string[] {
  const hosts = [
    process.env.DEPLOYMENT_URL,
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ];

  return hosts
    .filter((host): host is string => Boolean(host))
    .map((host) => (/^https?:\/\//i.test(host) ? host : `https://${host}`))
    .map((origin) => origin.toLowerCase().trim().replace(/\/+$/, ""));
}

/**
 * Resolve the allowed origins for this runtime.
 *
 * Computed per call rather than cached at module load so environment
 * configuration is honoured in tests and in long-lived server processes.
 */
function allowedOrigins(): string[] {
  // Localhost is not in this list: `isAllowedOrigin` accepts loopback origins
  // on any port, but only outside production. Hard-coded localhost entries
  // here made those origins live in production too.
  return Array.from(
    new Set([
      ...firebaseHostingOrigins(),
      ...appOrigins(),
      ...deploymentOrigins(),
      ...parseOriginList(process.env.APP_ALLOWED_ORIGINS),
    ])
  );
}

/**
 * Loopback origin on any port, e.g. `next dev` falling back to an ephemeral
 * port when 3000 is already taken.
 */
function isLoopbackOrigin(origin: string): boolean {
  return /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(origin);
}

/**
 * Check whether an origin is allowed.
 *
 * Note: Next.js renders on the server, so `request.headers.get("origin")`
 * is available. In a CSR-only client file, use the environment's
 * `window.origin` if needed.
 */
export function isAllowedOrigin(origin: string | null): boolean {
  // No Origin header is not a cross-origin request (same-origin, server-side,
  // or a non-browser client), so there is no origin to allow. Deny-by-default
  // is kept as the contract: `getCorsHeaders` only emits headers when an
  // origin was supplied, and the proxy only runs the CORS check on requests
  // that carry one, so an absent Origin never fails an API call.
  if (!origin) return false;
  const normalized = origin.toLowerCase().trim().replace(/\/+$/, "");

  // Local development is same-origin regardless of port. Pinning this to :3000
  // meant that whenever `next dev` picked another port, every API call from the
  // page was answered with 403 CORS_ORIGIN_NOT_ALLOWED — which surfaced as
  // "Unable to sign in" because profile creation runs through /api/profile.
  // Loopback cannot be reached by a remote attacker, so this is dev-only.
  // Loopback origins are accepted outside of production.
  if (process.env.NODE_ENV !== "production" && isLoopbackOrigin(normalized)) {
    return true;
  }

  return allowedOrigins().some((allowed) => {
    const candidate = allowed.toLowerCase().trim().replace(/\/+$/, "");
    // Exact match
    if (candidate === normalized) return true;
    // Explicit subdomain wildcard only: https://*.example.com
    if (candidate.startsWith("https://*.")) {
      const base = candidate.slice("https://*.".length);
      try {
        const parsed = new URL(normalized);
        return (
          parsed.protocol === "https:" &&
          parsed.hostname !== base &&
          parsed.hostname.endsWith("." + base)
        );
      } catch {
        return false;
      }
    }
    return false;
  });
}

/**
 * Build CORS headers for an incoming request.
 *
 * - Credentials must be included for cookie/XHR auth flows, which
 *   requires an explicit origin (never "*").
 * - Only the requested methods and headers are exposed.
 */
export function getCorsHeaders(requestOrigin: string | null) {
  const headers: Record<string, string> = {};

  if (requestOrigin && isAllowedOrigin(requestOrigin)) {
    headers["Access-Control-Allow-Origin"] = requestOrigin;
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS";
  headers["Access-Control-Allow-Headers"] =
    "Content-Type, Authorization, X-Requested-With, X-Firebase-AppCheck";
  headers["Access-Control-Max-Age"] = "86400";
  headers["Vary"] = "Origin";

  return headers;
}
