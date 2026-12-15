/**
 * Central authorization policy — the role × route matrix in code.
 *
 * Route handlers still enforce their own checks (`requireAuthWithProfile`,
 * `requireAdmin`, ownership reads). This module is the single table those
 * checks are described in, so the matrix in `docs/permissions.md`, the
 * completeness test (`policy.test.ts`) and the cross-user behaviour suite
 * (`policy.behavior.test.ts`) all read the same source. A route added without
 * an entry fails `policy.test.ts` instead of quietly escaping review.
 *
 * `audience` is the minimum strength of caller the handler accepts:
 *
 *   - `public`  — no session; the handler may still verify a signature/token
 *                 (PayPal webhook, signed unsubscribe, tracking tokens).
 *   - `machine` — a scheduled job authenticated by the cron HMAC. The proxy
 *                 classifies these as `public` because GitHub Actions has no
 *                 Firebase session, so they are deliberately not role-reachable.
 *   - `customer`— a verified Firebase customer (admins may also call).
 *   - `admin`   — the admin gate: role, App Check, MFA.
 *
 * `ownership` only narrows a customer route:
 *
 *   - `self`          — the caller's uid must own the resource (404 otherwise).
 *                       A collection route names no document; there a session is
 *                       enough and the handler scopes the query to the caller.
 *   - `self-or-staff` — the owner, or an admin acting in a staff capacity.
 *   - `any`           — no per-document ownership (admin surfaces, own profile).
 *   - `none`          — not applicable (public/machine routes).
 *
 * KEEP THIS TABLE IN STEP WITH THE HANDLERS. `policy.test.ts` compares it with
 * the generated route manifest and the route classifier, and requires every
 * path to appear in `docs/permissions.md`. If a handler is stricter than its
 * prefix (r2 upload, quote publishing, request status), the entry must say so.
 */

export type PolicyAudience = "public" | "machine" | "customer" | "admin";

export type PolicyOwnership = "self" | "self-or-staff" | "any" | "none";

export type Role = "anonymous" | "customer" | "admin";

export interface PolicyEntry {
  /** Route template exactly as it appears in `apiRoutes.generated.ts`. */
  readonly path: string;
  readonly audience: PolicyAudience;
  readonly ownership: PolicyOwnership;
  /** Why an exception exists, for reviewers reading the table. */
  readonly note?: string;
}

export interface Actor {
  readonly role: Role;
  readonly uid?: string;
}

export interface ResourceRef {
  /** uid recorded on the document the request names. */
  readonly ownerId?: string;
}

/**
 * The route table. One entry per handler; see the header for the vocabulary.
 */
export const POLICY: readonly PolicyEntry[] = [
  // ---------------------------------------------------------------- addresses
  { path: "/api/addresses", audience: "customer", ownership: "self" },
  {
    path: "/api/addresses/[addressId]",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/addresses/[addressId]/default",
    audience: "customer",
    ownership: "self",
  },

  // ------------------------------------------------------------------- admin
  { path: "/api/admin/analytics", audience: "admin", ownership: "any" },
  {
    path: "/api/admin/compliance/retention/purge",
    audience: "machine",
    ownership: "none",
    note: "cron HMAC; the proxy classifies it public so the signature is reached",
  },
  {
    path: "/api/admin/compliance/inspection-objects/sweep",
    audience: "machine",
    ownership: "none",
    note: "cron HMAC; deletes only objects older than the grace window that no request references",
  },
  { path: "/api/admin/customers", audience: "admin", ownership: "any" },
  {
    path: "/api/admin/notifications/broadcast",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/feature-flags",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/feature-flags/toggle",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/notifications/dead-letters",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/notifications/dead-letters/[id]/resend",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/notifications/outbox/drain",
    audience: "machine",
    ownership: "none",
    note: "cron HMAC",
  },
  {
    path: "/api/admin/payments/reconcile",
    audience: "machine",
    ownership: "none",
    note: "cron HMAC",
  },
  {
    path: "/api/admin/payments/sweep",
    audience: "machine",
    ownership: "none",
    note: "cron HMAC",
  },
  { path: "/api/admin/reports/[type]", audience: "admin", ownership: "any" },
  { path: "/api/admin/requests", audience: "admin", ownership: "any" },
  {
    path: "/api/admin/requests/[requestId]/additional-items",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/approve-international",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/partial-refund",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/partial-refund/complete",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/purchase",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/refund",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/refund-offer",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/refund/complete",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/refund/settle",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/staff-attribution",
    audience: "admin",
    ownership: "any",
    note: "resolves operator uids to emails for the SupportPanel; the stored email copies on the request document were removed (migration 008)",
  },
  {
    path: "/api/admin/requests/[requestId]/shipment",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/shipments",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/shipments/[shipmentId]/requests",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/support/[ticketId]/read",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/support/[ticketId]/resolve",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/tracking/refresh",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/warehouse/checklist",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/warehouse/inspection",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/warehouse/inspection/photos",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/[requestId]/warehouse/inspection/videos",
    audience: "admin",
    ownership: "any",
    note: "records a clip only after a HEAD confirms the stored type and size",
  },
  {
    path: "/api/admin/requests/[requestId]/warehouse/inspection/videos/[videoId]",
    audience: "admin",
    ownership: "any",
    note: "deletes the object first; the entry is cleared only after storage confirms",
  },
  {
    path: "/api/admin/requests/[requestId]/warehouse/storage-timer",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/requests/quotes/expire",
    audience: "machine",
    ownership: "none",
    note: "cron HMAC",
  },
  {
    path: "/api/admin/shipments/[shipmentId]",
    audience: "admin",
    ownership: "any",
  },
  { path: "/api/admin/users", audience: "admin", ownership: "any" },
  { path: "/api/admin/users/[uid]/block", audience: "admin", ownership: "any" },
  {
    path: "/api/admin/users/[uid]/delete",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/users/[uid]/mfa/reset",
    audience: "admin",
    ownership: "any",
  },
  {
    path: "/api/admin/users/[uid]/verify-email",
    audience: "admin",
    ownership: "any",
  },
  { path: "/api/admin/wallet/credit", audience: "admin", ownership: "any" },
  {
    path: "/api/admin/wallet/invariants",
    audience: "machine",
    ownership: "none",
    note: "cron HMAC",
  },
  {
    path: "/api/admin/errors/watch",
    audience: "machine",
    ownership: "none",
    note: "cron HMAC",
  },
  {
    path: "/api/admin/ops/health-snapshot",
    audience: "machine",
    ownership: "none",
    note: "cron HMAC",
  },

  // -------------------------------------------------------------------- auth
  { path: "/api/auth/login-intent", audience: "public", ownership: "none" },
  {
    path: "/api/auth/mfa/backup-codes/regenerate",
    audience: "customer",
    ownership: "self",
  },
  { path: "/api/auth/mfa/session", audience: "customer", ownership: "self" },
  { path: "/api/auth/mfa/status", audience: "customer", ownership: "self" },
  { path: "/api/auth/mfa/totp/setup", audience: "customer", ownership: "self" },
  {
    path: "/api/auth/mfa/totp/verify",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/auth/password-leak-check",
    audience: "public",
    ownership: "none",
    note: "receives only a SHA-1 prefix",
  },
  {
    path: "/api/auth/resend-verification",
    audience: "customer",
    ownership: "self",
  },
  { path: "/api/auth/session", audience: "customer", ownership: "self" },
  {
    path: "/api/auth/verify-email-link",
    audience: "public",
    ownership: "none",
    note: "signed link; the caller is unverified by definition",
  },

  // --------------------------------------------------------- public / signals
  { path: "/api/client-errors", audience: "public", ownership: "none" },
  { path: "/api/compliance/breach", audience: "admin", ownership: "any" },
  { path: "/api/compliance/dashboard", audience: "admin", ownership: "any" },
  { path: "/api/csp-report", audience: "public", ownership: "none" },
  { path: "/api/locale", audience: "public", ownership: "none" },
  { path: "/api/health", audience: "public", ownership: "none" },

  // ------------------------------------------------------- customer surfaces
  { path: "/api/notifications", audience: "customer", ownership: "self" },
  {
    path: "/api/notifications/[notificationId]",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/notifications/clear-read",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/notifications/preferences",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/notifications/read-all",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/notifications/unsubscribe",
    audience: "public",
    ownership: "none",
    note: "signed one-click token; no session by definition",
  },
  {
    path: "/api/payment/complete-wallet",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/paypal/capture-order",
    audience: "customer",
    ownership: "self",
  },
  { path: "/api/paypal/create-order", audience: "customer", ownership: "self" },
  { path: "/api/profile", audience: "customer", ownership: "self" },
  {
    path: "/api/profile/preferences",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/r2/upload",
    audience: "admin",
    ownership: "any",
    note: "admin action on the customer prefix; routeAuth classifies it admin via an exact entry",
  },
  {
    path: "/api/r2/upload-url",
    audience: "admin",
    ownership: "any",
    note: "mints a short-lived presigned PUT for an inspection clip; the same admin gate as the photo upload",
  },
  {
    path: "/api/r2/view",
    audience: "customer",
    ownership: "self-or-staff",
    note: "owner reads their photos; a staff read takes the admin gate",
  },

  // ----------------------------------------------------------------- requests
  { path: "/api/requests", audience: "customer", ownership: "self" },
  {
    path: "/api/requests/[requestId]/additional-items",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/requests/[requestId]/approve-quote",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/requests/[requestId]/approve-international",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/requests/[requestId]/partial-refund",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/requests/[requestId]/quote",
    audience: "admin",
    ownership: "any",
    note: "admin action on the customer prefix; routeAuth classifies it admin via an exact entry",
  },
  {
    path: "/api/requests/[requestId]/refund",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/requests/[requestId]/request-new-quote",
    audience: "customer",
    ownership: "self",
  },
  {
    path: "/api/requests/[requestId]/shipment-status",
    audience: "admin",
    ownership: "any",
    note: "admin action on the customer prefix; routeAuth classifies it admin via an exact entry",
  },
  {
    path: "/api/requests/[requestId]/status",
    audience: "admin",
    ownership: "any",
    note: "admin action on the customer prefix; routeAuth classifies it admin via an exact entry",
  },

  // ------------------------------------------------------------ operator-only
  { path: "/api/send-email", audience: "admin", ownership: "any" },
  {
    path: "/api/support/[ticketId]/message",
    audience: "customer",
    ownership: "self",
  },
  { path: "/api/tracking/[trackingId]", audience: "public", ownership: "none" },
  {
    path: "/api/user/age-verification",
    audience: "customer",
    ownership: "self",
  },
  { path: "/api/user/consent", audience: "customer", ownership: "self" },
  { path: "/api/user/data", audience: "customer", ownership: "self" },
  { path: "/api/user/erase", audience: "customer", ownership: "self" },
  { path: "/api/user/export", audience: "customer", ownership: "self" },
  { path: "/api/user/grievance", audience: "customer", ownership: "self" },
  { path: "/api/user/password", audience: "customer", ownership: "self" },
  { path: "/api/webhook", audience: "public", ownership: "none" },
  { path: "/api/whatsapp/test", audience: "admin", ownership: "any" },
] as const;

/** The policy entry for a route template, if one is declared. */
export function policyFor(path: string): PolicyEntry | undefined {
  return POLICY.find((entry) => entry.path === path);
}

/**
 * The central authorization oracle.
 *
 * `path` is the route template (e.g. `/api/requests/[requestId]/status`), not a
 * concrete URL, so the answer does not depend on which ids exist. A machine
 * route is never reachable through a role; its caller proves possession of the
 * cron secret, which this function cannot see.
 */
export function can(
  actor: Actor,
  path: string,
  resource?: ResourceRef
): boolean {
  const entry = policyFor(path);

  if (!entry) return false;
  if (entry.audience === "public") return true;
  if (entry.audience === "machine") return false;
  if (actor.role === "anonymous") return false;

  if (entry.audience === "admin" && actor.role !== "admin") return false;

  if (entry.ownership === "any" || entry.ownership === "none") return true;

  if (entry.ownership === "self-or-staff" && actor.role === "admin") {
    return true;
  }

  if (!actor.uid) return false;

  // No document named: a collection route such as `GET /api/requests`. The
  // handler scopes the query to the caller, so a session is the whole answer.
  if (!resource) return true;

  // A named document must carry an owner; an ownerless record is not public.
  if (!resource.ownerId) return false;

  return actor.uid === resource.ownerId;
}
