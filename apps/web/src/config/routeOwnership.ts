/**
 * Ownership scoping declarations for parameterized API routes.
 *
 * The classification table (routeAuth.ts) answers "who may call this route
 * class at all". This table answers the object-level question the classification
 * cannot: **whose** resource may a caller touch. It is the single place where
 * the cross-user contract is declared, and the authorization matrix test uses
 * it two ways:
 *
 *  1. Every parameterized route (a path containing `[...]`) must be declared
 *     here — a new resource route without a declaration fails the suite, so
 *     scoping cannot be forgotten the way a handler check can.
 *  2. `docs/permissions.md` is generated from it, so the human-readable
 *     matrix and the enforced table cannot drift.
 *
 * Scopes:
 *  - "owner-uid":    the resource document carries the caller's uid; a foreign
 *                    id answers 404 (not 403 — existence is not disclosed).
 *  - "admin-role":   the resource is operator-side; requireAdmin gates it and
 *                    an unknown id answers 404.
 *  - "signed-token": the path parameter itself is the credential (tracking
 *                    tokens, unsubscribe tokens); no session exists.
 */

export type OwnershipScope =
  | "owner-uid"
  | "admin-role"
  | "signed-token";

export interface OwnershipDeclaration {
  /** Route path pattern, same shape as the filesystem (`[requestId]`). */
  pattern: string;
  scope: OwnershipScope;
  /** What the document key is scoped by, in one line. */
  note: string;
}

export const OWNERSHIP_SCOPES: OwnershipDeclaration[] = [
  // --- Customer-owned resources: foreign id answers 404 ---
  {
    pattern: "/api/requests/[requestId]",
    scope: "owner-uid",
    note: "request document carries the customer's uid; every sub-route re-checks it",
  },
  {
    pattern: "/api/addresses/[addressId]",
    scope: "owner-uid",
    note: "address document carries the customer's uid",
  },
  {
    pattern: "/api/notifications/[notificationId]",
    scope: "owner-uid",
    note: "notification document carries the customer's uid",
  },
  {
    pattern: "/api/support/[ticketId]/message",
    scope: "owner-uid",
    note: "support ticket carries the customer's uid; admin replies arrive by email, not this route",
  },

  // --- Operator-side resources: requireAdmin gates the whole family ---
  {
    pattern: "/api/admin/requests/[requestId]",
    scope: "admin-role",
    note: "operator workflow on any request; requireAdmin in every handler",
  },
  {
    pattern: "/api/admin/shipments/[shipmentId]",
    scope: "admin-role",
    note: "operator shipment correction; requireAdmin",
  },
  {
    pattern: "/api/admin/users/[uid]",
    scope: "admin-role",
    note: "operator action on an account; requireAdmin, actions audited via recordAdminAudit",
  },
  {
    pattern: "/api/admin/reports/[type]",
    scope: "admin-role",
    note: "operator report export; requireAdmin",
  },

  // --- The path parameter is the credential ---
  {
    pattern: "/api/tracking/[trackingId]",
    scope: "signed-token",
    note: "public tracking by signed ShipIN number; field-by-field projection only",
  },
];
