# API permissions matrix

Generated from `src/config/routeAuth.ts` (classification), the route tree and
`src/config/routeOwnership.ts` (resource scoping) by
`src/config/permissions.test.ts`. **Do not edit by hand** — regenerate with
`UPDATE_PERMISSIONS_DOC=1 npx vitest run src/config/permissions.test.ts`; a hand
edit or an unregenerated route fails the sync test.

## The three classes

| Class | Edge proxy | Handler | Typical caller |
| --- | --- | --- | --- |
| `public` | passes through | own contract (HMAC, signed token, bounded body) | anyone, GitHub Actions cron, browser pre-session |
| `customer` | requires a Bearer token (401 without) | `requireAuth*` verifies token + verified email | signed-in customer |
| `admin` | requires a Bearer token (401 without) | `requireAdmin` verifies role + MFA | operator |

## Enforcement layers

1. **Edge proxy** — classifies every request; anonymous callers on
   customer/admin routes get 401, unclassified routes fail closed with 500
   in production. Presence only: role checks are downstream.
2. **Handler** — `requireAuth*` / `requireAdmin` verify what the proxy
   cannot (signature validity, role, MFA).
3. **Ownership scoping** — resource documents are matched against the
   caller's uid; a foreign id answers **404**, never 403, so existence is
   not disclosed.

Cron routes classified `public` under `/api/admin` authenticate themselves
with a timestamp + HMAC signed with `CRON_SECRET` (`verifyCronRequest`);
the proxy still rate-limits them.

## Matrix

| Route | Class | Resource scope |
| --- | --- | --- |
| `/api/addresses` | `customer` | — |
| `/api/addresses/[addressId]` | `customer` | owner-uid |
| `/api/addresses/[addressId]/default` | `customer` | owner-uid |
| `/api/admin/analytics` | `admin` | admin-role |
| `/api/admin/compliance/retention/purge` | `public` | — |
| `/api/admin/customers` | `admin` | admin-role |
| `/api/admin/notifications/broadcast` | `admin` | admin-role |
| `/api/admin/notifications/outbox/drain` | `public` | — |
| `/api/admin/payments/reconcile` | `public` | — |
| `/api/admin/payments/sweep` | `public` | — |
| `/api/admin/reports/[type]` | `admin` | admin-role |
| `/api/admin/requests` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/additional-items` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/approve-international` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/partial-refund` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/partial-refund/complete` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/purchase` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/refund` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/refund-offer` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/refund/complete` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/refund/settle` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/shipment` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/tracking/refresh` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/warehouse/checklist` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/warehouse/inspection` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/warehouse/inspection/photos` | `admin` | admin-role |
| `/api/admin/requests/[requestId]/warehouse/storage-timer` | `admin` | admin-role |
| `/api/admin/requests/quotes/expire` | `public` | — |
| `/api/admin/shipments/[shipmentId]` | `admin` | admin-role |
| `/api/admin/users` | `admin` | admin-role |
| `/api/admin/users/[uid]/block` | `admin` | admin-role |
| `/api/admin/users/[uid]/delete` | `admin` | admin-role |
| `/api/admin/users/[uid]/mfa/reset` | `admin` | admin-role |
| `/api/admin/users/[uid]/verify-email` | `admin` | admin-role |
| `/api/admin/wallet/credit` | `admin` | admin-role |
| `/api/admin/wallet/invariants` | `public` | — |
| `/api/auth/login-intent` | `public` | — |
| `/api/auth/mfa/backup-codes/regenerate` | `customer` | — |
| `/api/auth/mfa/session` | `customer` | — |
| `/api/auth/mfa/status` | `customer` | — |
| `/api/auth/mfa/totp/setup` | `customer` | — |
| `/api/auth/mfa/totp/verify` | `customer` | — |
| `/api/auth/password-leak-check` | `public` | — |
| `/api/auth/resend-verification` | `customer` | — |
| `/api/auth/session` | `customer` | — |
| `/api/auth/verify-email-link` | `public` | — |
| `/api/client-errors` | `public` | — |
| `/api/compliance/breach` | `admin` | admin-role |
| `/api/compliance/dashboard` | `admin` | admin-role |
| `/api/csp-report` | `public` | — |
| `/api/health` | `public` | — |
| `/api/notifications` | `customer` | — |
| `/api/notifications/[notificationId]` | `customer` | owner-uid |
| `/api/notifications/clear-read` | `customer` | — |
| `/api/notifications/preferences` | `customer` | — |
| `/api/notifications/read-all` | `customer` | — |
| `/api/notifications/unsubscribe` | `public` | — |
| `/api/payment/complete-wallet` | `customer` | — |
| `/api/paypal/capture-order` | `customer` | — |
| `/api/paypal/create-order` | `customer` | — |
| `/api/profile` | `customer` | — |
| `/api/profile/preferences` | `customer` | — |
| `/api/r2/upload` | `admin` | admin-role |
| `/api/r2/view` | `customer` | — |
| `/api/requests` | `customer` | — |
| `/api/requests/[requestId]/additional-items` | `customer` | owner-uid |
| `/api/requests/[requestId]/approve-quote` | `customer` | owner-uid |
| `/api/requests/[requestId]/partial-refund` | `customer` | owner-uid |
| `/api/requests/[requestId]/quote` | `admin` | owner-uid |
| `/api/requests/[requestId]/refund` | `customer` | owner-uid |
| `/api/requests/[requestId]/request-new-quote` | `customer` | owner-uid |
| `/api/requests/[requestId]/shipment-status` | `admin` | owner-uid |
| `/api/requests/[requestId]/status` | `admin` | owner-uid |
| `/api/send-email` | `admin` | admin-role |
| `/api/support/[ticketId]/message` | `customer` | owner-uid |
| `/api/tracking/[trackingId]` | `public` | signed-token |
| `/api/user/age-verification` | `customer` | — |
| `/api/user/consent` | `customer` | — |
| `/api/user/data` | `customer` | — |
| `/api/user/erase` | `customer` | — |
| `/api/user/export` | `customer` | — |
| `/api/user/grievance` | `customer` | — |
| `/api/user/password` | `customer` | — |
| `/api/webhook` | `public` | — |
| `/api/whatsapp/test` | `admin` | admin-role |

## Ownership declarations

| Pattern | Scope | Note |
| --- | --- | --- |
| `/api/requests/[requestId]` | `owner-uid` | request document carries the customer's uid; every sub-route re-checks it |
| `/api/addresses/[addressId]` | `owner-uid` | address document carries the customer's uid |
| `/api/notifications/[notificationId]` | `owner-uid` | notification document carries the customer's uid |
| `/api/support/[ticketId]/message` | `owner-uid` | support ticket carries the customer's uid; admin replies arrive by email, not this route |
| `/api/admin/requests/[requestId]` | `admin-role` | operator workflow on any request; requireAdmin in every handler |
| `/api/admin/shipments/[shipmentId]` | `admin-role` | operator shipment correction; requireAdmin |
| `/api/admin/users/[uid]` | `admin-role` | operator action on an account; requireAdmin, actions audited via recordAdminAudit |
| `/api/admin/reports/[type]` | `admin-role` | operator report export; requireAdmin |
| `/api/tracking/[trackingId]` | `signed-token` | public tracking by signed ShipIN number; field-by-field projection only |

