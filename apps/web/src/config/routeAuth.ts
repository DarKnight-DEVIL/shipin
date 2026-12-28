/**
 * Route authentication classification.
 *
 * Every API route must be classified, because the proxy enforces auth at the
 * edge as a safety net for handlers that forget their own check. Kept in its own
 * module with no Node built-ins: the proxy bundle is edge-safe, while the
 * startup validator (which enumerates `src/app/api/**\/route.ts` from disk) is
 * Node-only and imports this table.
 *
 * - "public":   no authentication (health, webhook, anonymous sign-in helpers)
 * - "customer": valid Firebase ID token (Bearer) + verified email
 * - "admin":    admin role + MFA (enforced by requireAdmin in the route)
 *
 * Matching is by path: an exact entry wins, otherwise the longest prefix.
 */
export type RouteAuth = "public" | "customer" | "admin";

export const ROUTE_AUTH_CLASSIFICATION: Record<string, RouteAuth> = {
  // --- Public ---
  "/api/health": "public",
  "/api/webhook": "public",
  // Customers look up their own shipment from /track without an account, and
  // the route itself only accepts a ShipIN number and returns a field-by-field
  // projection. Classifying it "customer" made a signed-out visitor's first
  // lookup 401, so the public tracking page could never show anything.
  "/api/tracking": "public",
  // CSP violation reports arrive from the browser before any session exists,
  // and browsers drop the `Authorization` header on `report-uri` posts. This
  // endpoint is a bounded-body logger; classifying it "customer" made every
  // report a 401 and silently disabled CSP monitoring in production.
  // Language preference. Sets one cookie to one of two known values and redirects
  // back; there is no session to require, and the switcher sits on a public page.
  "/api/locale": "public",
  "/api/csp-report": "public",
  // Browser error reports. Anonymous for the same reason as the CSP report:
  // the errors worth having happen before sign-in, and a 401 would silently
  // disable client error tracking in production. Bounded body, strict rate
  // limit, and always a 204.
  "/api/client-errors": "public",
  // Sign-in entry points. These are pre-authentication by definition: the whole
  // point of login-intent is to meter anonymous attempts, and the password leak
  // check only ever sees a 5-char SHA-1 prefix. Classifying the /api/auth
  // prefix "customer" made every sign-in 401 before the user could submit
  // credentials. The MFA routes below still need a session, and the exact-match
  // entries here take precedence over that prefix.
  "/api/auth/login-intent": "public",
  "/api/auth/password-leak-check": "public",
  // The permanent verification link. The caller is unverified by definition. The
  // proxy only checks that a bearer token is *present* on customer routes, and this
  // one is opened from an email with no session at all, so it has to be public; the
  // handler checks the signature itself.
  "/api/auth/verify-email-link": "public",
  // The hourly quote sweep authenticates itself: a timestamp plus an HMAC of it
  // signed with CRON_SECRET (see the route). GitHub Actions calls it with no
  // Firebase session, so under the "/api/admin" prefix the proxy answered every
  // run with 401 AUTHENTICATION_REQUIRED before the handler could check the
  // signature — the cron had never expired a single quote. The handler still
  // refuses a caller that cannot produce a valid signature, and the proxy keeps
  // rate-limiting it. An exact entry, so the admin prefix still covers every
  // other route below it.
  "/api/admin/requests/quotes/expire": "public",
  // One-click email unsubscribe. The person clicking a link in their inbox has
  // no session by definition; the signed token in the URL authorises exactly
  // one action (turn email off for the account it names). Under the
  // "/api/notifications" prefix below, the proxy answered every unsubscribe
  // click with 401 before the handler could verify the signature.
  "/api/notifications/unsubscribe": "public",
  // Daily retention purge. Like the quote sweep it authenticates itself with a
  // timestamp + HMAC signed with CRON_SECRET; GitHub Actions has no Firebase
  // session, so under the "/api/admin" prefix the proxy would otherwise answer
  // every run with 401 before the signature is checked.
  "/api/admin/compliance/retention/purge": "public",
  // Daily sweep of uploads that were written but never recorded on a request.
  // Same cron HMAC contract as the purge above: GitHub Actions has no Firebase
  // session, so the admin prefix would answer 401 before the signature is read.
  "/api/admin/compliance/inspection-objects/sweep": "public",
  // Daily PayPal ↔ Firestore reconciliation, same shape as the two sweeps
  // above: a timestamp plus an HMAC signed with CRON_SECRET, called from GitHub
  // Actions with no Firebase session. Under the "/api/admin" prefix the proxy
  // answered every run with 401 before `verifyCronRequest` could look at the
  // signature, so the job replayed nothing and reported nothing. The handler
  // still refuses an unsigned caller and the proxy keeps rate-limiting it.
  "/api/admin/payments/reconcile": "public",
  // Nightly wallet ledger invariant sweep. Same HMAC contract as the payment
  // reconciler: GitHub Actions has no Firebase session, so under the admin
  // prefix the proxy would answer 401 before the signature is checked. The
  // handler still refuses an unsigned caller.
  "/api/admin/wallet/invariants": "public",
  // Hourly PayPal settlement sweep. Same HMAC contract: it settles payments
  // PayPal captured but the app never recorded, and GitHub Actions has no
  // Firebase session, so the admin prefix would answer 401 before the signature
  // was checked. The handler still refuses an unsigned caller.
  "/api/admin/payments/sweep": "public",
  // Hourly notification outbox drain. Same HMAC contract as the sweeps above:
  // GitHub Actions has no Firebase session, so under the admin prefix the proxy
  // would answer 401 before `verifyCronRequest` could look at the signature. The
  // handler still refuses an unsigned caller.
  "/api/admin/notifications/outbox/drain": "public",
  // Every-15-minutes threshold check over tracked server errors. Same HMAC
  // contract as the sweeps above: GitHub Actions has no Firebase session, so
  // under the admin prefix the proxy would answer 401 before the signature was
  // checked. The handler still refuses an unsigned caller.
  "/api/admin/errors/watch": "public",
  // Hourly health snapshot for the status pages. Same HMAC contract: no Firebase
  // session exists for a cron caller, so the edge must let it through and the
  // handler refuses an unsigned request.
  "/api/admin/ops/health-snapshot": "public",
  // Admin actions on a customer's request: the handler calls requireAdmin, so
  // the classification must say admin — the /api/requests prefix below is the
  // customer default and these exact entries override it. Misclassifying them
  // as customer let any signed-in customer's token past the edge (the handler
  // still 403'd, but the matrix and the edge safety net both lied).
  "/api/requests/[requestId]/quote": "admin",
  "/api/requests/[requestId]/status": "admin",
  "/api/requests/[requestId]/shipment-status": "admin",

  // --- Customer ---
  "/api/profile": "customer",
  "/api/requests": "customer",
  "/api/paypal": "customer",
  "/api/payment": "customer",
  "/api/r2": "customer",
  // Photo upload is an admin action (inspection photos go in through the
  // admin panel); the handler calls requireAdmin from lib/adminAuth. The
  // /api/r2 prefix stays customer for the signed-URL download side.
  "/api/r2/upload": "admin",
  // Mints the presigned PUT for an inspection clip. Same gate as the photo
  // upload above, and the same reason: only staff write warehouse evidence.
  "/api/r2/upload-url": "admin",
  "/api/support": "customer",
  "/api/user": "customer",
  "/api/notifications": "customer",
  "/api/addresses": "customer",
  "/api/wallet": "customer",
  // Every route currently under this prefix authenticates with a Firebase ID
  // token: the MFA routes call `requireAuthWithProfile` (or verify the Bearer
  // token themselves), so "customer" is the correct default and fails closed.
  // A new PRE-authentication route (sign-in, reset) must be added as an exact
  // "public" entry above; it must not rely on this prefix.
  "/api/auth": "customer",

  // --- Admin ---
  "/api/admin": "admin",
  // Privileged operator surfaces. Each handler already calls requireAdmin; the
  // proxy used to treat them as unknown, which in production meant every
  // request was rejected with a 500 ROUTE_UNCLASSIFIED (or, for /api/compliance,
  // an unclassified warning) instead of a clean 401/403 from the handler.
  "/api/send-email": "admin",
  "/api/whatsapp": "admin",
  "/api/compliance": "admin",
};

export type RouteClassification = RouteAuth | "unclassified";

/**
 * Entries that classify exactly one path and must not cover its children.
 *
 * Matching below is prefix-based, which is what lets `/api/admin` cover every
 * route under it. An exception carved out of a protected prefix has the
 * opposite requirement: a future `/api/admin/requests/quotes/expire/something`
 * must not inherit the cron route's "public" by accident. Keep every such
 * exception in this set, so the carve-out cannot leak.
 */
const EXACT_ONLY: ReadonlySet<string> = new Set([
  "/api/auth/login-intent",
  "/api/auth/password-leak-check",
  "/api/auth/verify-email-link",
  "/api/admin/requests/quotes/expire",
  "/api/admin/compliance/retention/purge",
  "/api/admin/compliance/inspection-objects/sweep",
  "/api/admin/payments/reconcile",
  "/api/admin/wallet/invariants",
  "/api/admin/payments/sweep",
  "/api/admin/notifications/outbox/drain",
  "/api/admin/errors/watch",
  "/api/admin/ops/health-snapshot",
  "/api/notifications/unsubscribe",
]);

/**
 * Match a concrete request pathname against a `[param]` route template.
 *
 * Without this, a template entry such as `/api/requests/[requestId]/quote`
 * only classified the literal template string and every real request fell
 * through to the shorter `/api/requests` customer prefix. `[param]` stands
 * for exactly one non-empty path segment.
 */
function templateMatches(pathname: string, template: string): boolean {
  if (!template.includes("[")) return false;
  const pattern = template
    .split("[")
    .map((part, index) => {
      if (index === 0) return escapeRegex(part);
      const close = part.indexOf("]");
      return "[^/]+" + escapeRegex(part.slice(close + 1));
    })
    .join("");
  return new RegExp(`^${pattern}$`).test(pathname);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function classifyRoute(pathname: string): RouteClassification {
  const exact = ROUTE_AUTH_CLASSIFICATION[pathname];
  if (exact) return exact;

  // Dynamic templates beat prefix fallbacks: an admin carve-out on a dynamic
  // path must not fall through to the customer prefix of its parent.
  for (const [template, classification] of Object.entries(
    ROUTE_AUTH_CLASSIFICATION
  )) {
    if (templateMatches(pathname, template)) return classification;
  }

  let match: RouteAuth | null = null;
  let matchLength = -1;
  for (const [prefix, classification] of Object.entries(
    ROUTE_AUTH_CLASSIFICATION
  )) {
    if (EXACT_ONLY.has(prefix)) continue;
    if (pathname.startsWith(prefix) && prefix.length > matchLength) {
      match = classification;
      matchLength = prefix.length;
    }
  }
  return match ?? "unclassified";
}
