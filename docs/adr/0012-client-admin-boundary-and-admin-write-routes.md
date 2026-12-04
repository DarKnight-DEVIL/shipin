# 0012 — Client/admin boundary: customer code never imports admin modules; admin writes go through `/api/admin` routes

**Status:** Accepted
**Date:** 2026-12-04

## Context

The codebase grew with admin operations living in customer client modules and
vice versa, all enforced (where at all) only by the Firestore rules. A sweep
in December 2024 found the concrete failure mode this produces: the customer's
approve-international action on the invoice page did a direct browser-side
`updateDoc` on `requests` — a write the rules deny to customers — so the
button failed with a permission error every time it was pressed. The same
shape existed elsewhere: admin inspection, storage-timer, checklist,
consolidation and support writes were browser-side SDK calls whose only
protection was `isAdmin()` in the rules, with no validation, no audit row, and
initial document states duplicated in client code.

Two relationships had to be sorted out, because both are legitimate when
declared:

- **Shared modules** serve both audiences because the rules scope every read
  and the one customer write per caller (the user's own profile, the support
  client, the read-only shipments client, the dual-role `useSupport` hook).
- **Admin-only operations** (consolidation writes, resolving tickets, the
  all-tickets view) must live in admin code and — for writes — behind
  `/api/admin` routes that validate, check authorization server-side, and
  write an `adminAuditLog` row.

## Decision

1. **Customer code never imports admin modules** (`features/admin/**`,
   `components/admin/**`, `lib/adminAuth`, `lib/adminAudit`).
2. **Admin code never imports customer-only modules.** Shared modules are
   declared, with a reason, in the boundary check script.
3. **Admin writes go through `/api/admin` routes** with `requireAdmin`, zod
   validation and an audit row — never through browser-side SDK writes. Reads
   stay client-side: they need no audit and the rules already scope them.
4. The line is held by **`npm run check:client-admin-boundary`**
   (`apps/web/scripts/check-client-admin-boundary.mjs`), wired into CI next to
   `check:orphan-modules`. A violation fails the build; the fix is to move the
   function to the side that owns it, not to add an exception.

The customer approval flow got its own route
(`POST /api/requests/[requestId]/approve-international`), and the admin
consolidation and support writes moved behind
`POST /api/admin/shipments`, `POST /api/admin/shipments/[shipmentId]/requests`
(which verifies the request belongs to the shipment's customer inside the
transaction), `POST /api/admin/support/[ticketId]/resolve` and
`POST /api/admin/support/[ticketId]/read`.

## Consequences

- A customer-side regression can no longer reach an admin capability by
  import; the compiler of record for this rule is CI, not code review.
- Admin actions are auditable end to end: every state-changing admin call
  carries an `adminAuditLog` row with the actor, target and detail.
- Client code duplicates no server semantics (initial states, grace windows,
  state machines) — the route's read is the authority.
- New admin features follow the same shape by default: route first, thin
  client function second. A new exception to the boundary means editing the
  check script's shared lists **with a written reason**, which is the review
  point.

## Reconsider when

- A genuinely shared write appears (both audiences legitimately mutate the
  same document) — then the module moves to the shared list with the rules
  that scope it named in the reason.
- The admin surface grows enough that per-route audit rows want a shared
  helper for common detail shapes (amounts, request ids) — refactor then, not
  preemptively.
