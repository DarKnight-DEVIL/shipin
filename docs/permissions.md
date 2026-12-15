# API permissions matrix

Generated from `src/config/policy.ts` (the central policy table),
`src/config/routeAuth.ts` (edge classification) and the route tree by
`src/config/permissions.test.ts`. **Do not edit by hand** — regenerate with
`UPDATE_PERMISSIONS_DOC=1 npx vitest run src/config/permissions.test.ts`; a hand
edit or an unregenerated route fails the sync test.

## The vocabulary

Policy audiences (from `policy.ts`) say the minimum strength of caller the
handler accepts; the edge classification says what the proxy checks:

| Policy audience | Edge class | Handler | Typical caller |
| --- | --- | --- | --- |
| `public` | `public` | own contract (HMAC, signed token, bounded body) | anyone, GitHub Actions cron, browser pre-session |
| `machine` | `public` | cron HMAC (`verifyCronRequest`) | GitHub Actions schedule only — no role can reach it |
| `customer` | `customer` | `requireAuth*` verifies token + verified email | signed-in customer |
| `admin` | `admin` | `requireAdmin` verifies role + MFA | operator |

## Enforcement layers

1. **Edge proxy** — classifies every request; anonymous callers on
   customer/admin routes get 401, unclassified routes fail closed with 500
   in production. Presence only: role checks are downstream.
2. **Handler** — `requireAuth*` / `requireAdmin` verify what the proxy
   cannot (signature validity, role, MFA).
3. **Ownership scoping** — decided by `can()` from the policy table
   through `deniedByPolicy` (`src/lib/policyGuard.ts`), the load-bearing
   bridge handlers delegate decisions to: `self` routes match the document's
   owner against the caller's uid and answer **404** (never 403) on a
   foreign id, so existence is not disclosed; `self-or-staff` lets an
   admin read staff-visible resources; `any` is operator-side.

Machine routes under the admin prefix authenticate themselves with a
timestamp + HMAC signed with CRON_SECRET (verifyCronRequest); the proxy
still rate-limits them.

## Matrix

| Route | Audience | Edge | Ownership | Note |
| --- | --- | --- | --- | --- |
| `/api/addresses` | customer | customer | self |  |
| `/api/addresses/[addressId]` | customer | customer | self |  |
| `/api/addresses/[addressId]/default` | customer | customer | self |  |
| `/api/admin/analytics` | admin | admin | any |  |
| `/api/admin/compliance/inspection-objects/sweep` | machine | public | none | cron HMAC; deletes only objects older than the grace window that no request references |
| `/api/admin/compliance/retention/purge` | machine | public | none | cron HMAC; the proxy classifies it public so the signature is reached |
| `/api/admin/customers` | admin | admin | any |  |
| `/api/admin/errors/watch` | machine | public | none | cron HMAC |
| `/api/admin/feature-flags` | admin | admin | any |  |
| `/api/admin/feature-flags/toggle` | admin | admin | any |  |
| `/api/admin/notifications/broadcast` | admin | admin | any |  |
| `/api/admin/notifications/dead-letters` | admin | admin | any |  |
| `/api/admin/notifications/dead-letters/[id]/resend` | admin | admin | any |  |
| `/api/admin/notifications/outbox/drain` | machine | public | none | cron HMAC |
| `/api/admin/ops/health-snapshot` | machine | public | none | cron HMAC |
| `/api/admin/payments/reconcile` | machine | public | none | cron HMAC |
| `/api/admin/payments/sweep` | machine | public | none | cron HMAC |
| `/api/admin/reports/[type]` | admin | admin | any |  |
| `/api/admin/requests` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/additional-items` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/approve-international` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/partial-refund` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/partial-refund/complete` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/purchase` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/refund` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/refund-offer` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/refund/complete` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/refund/settle` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/shipment` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/staff-attribution` | admin | admin | any | resolves operator uids to emails for the SupportPanel; the stored email copies on the request document were removed (migration 008) |
| `/api/admin/requests/[requestId]/tracking/refresh` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/warehouse/checklist` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/warehouse/inspection` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/warehouse/inspection/photos` | admin | admin | any |  |
| `/api/admin/requests/[requestId]/warehouse/inspection/videos` | admin | admin | any | records a clip only after a HEAD confirms the stored type and size |
| `/api/admin/requests/[requestId]/warehouse/inspection/videos/[videoId]` | admin | admin | any | deletes the object first; the entry is cleared only after storage confirms |
| `/api/admin/requests/[requestId]/warehouse/storage-timer` | admin | admin | any |  |
| `/api/admin/requests/quotes/expire` | machine | public | none | cron HMAC |
| `/api/admin/shipments` | admin | admin | any |  |
| `/api/admin/shipments/[shipmentId]` | admin | admin | any |  |
| `/api/admin/shipments/[shipmentId]/requests` | admin | admin | any |  |
| `/api/admin/support/[ticketId]/read` | admin | admin | any |  |
| `/api/admin/support/[ticketId]/resolve` | admin | admin | any |  |
| `/api/admin/users` | admin | admin | any |  |
| `/api/admin/users/[uid]/block` | admin | admin | any |  |
| `/api/admin/users/[uid]/delete` | admin | admin | any |  |
| `/api/admin/users/[uid]/mfa/reset` | admin | admin | any |  |
| `/api/admin/users/[uid]/verify-email` | admin | admin | any |  |
| `/api/admin/wallet/credit` | admin | admin | any |  |
| `/api/admin/wallet/invariants` | machine | public | none | cron HMAC |
| `/api/auth/login-intent` | public | public | none |  |
| `/api/auth/mfa/backup-codes/regenerate` | customer | customer | self |  |
| `/api/auth/mfa/session` | customer | customer | self |  |
| `/api/auth/mfa/status` | customer | customer | self |  |
| `/api/auth/mfa/totp/setup` | customer | customer | self |  |
| `/api/auth/mfa/totp/verify` | customer | customer | self |  |
| `/api/auth/password-leak-check` | public | public | none | receives only a SHA-1 prefix |
| `/api/auth/resend-verification` | customer | customer | self |  |
| `/api/auth/session` | customer | customer | self |  |
| `/api/auth/verify-email-link` | public | public | none | signed link; the caller is unverified by definition |
| `/api/client-errors` | public | public | none |  |
| `/api/compliance/breach` | admin | admin | any |  |
| `/api/compliance/dashboard` | admin | admin | any |  |
| `/api/csp-report` | public | public | none |  |
| `/api/health` | public | public | none |  |
| `/api/locale` | public | public | none |  |
| `/api/notifications` | customer | customer | self |  |
| `/api/notifications/[notificationId]` | customer | customer | self |  |
| `/api/notifications/clear-read` | customer | customer | self |  |
| `/api/notifications/preferences` | customer | customer | self |  |
| `/api/notifications/read-all` | customer | customer | self |  |
| `/api/notifications/unsubscribe` | public | public | none | signed one-click token; no session by definition |
| `/api/payment/complete-wallet` | customer | customer | self |  |
| `/api/paypal/capture-order` | customer | customer | self |  |
| `/api/paypal/create-order` | customer | customer | self |  |
| `/api/profile` | customer | customer | self |  |
| `/api/profile/preferences` | customer | customer | self |  |
| `/api/r2/upload` | admin | admin | any | admin action on the customer prefix; routeAuth classifies it admin via an exact entry |
| `/api/r2/upload-url` | admin | admin | any | mints a short-lived presigned PUT for an inspection clip; the same admin gate as the photo upload |
| `/api/r2/view` | customer | customer | self-or-staff | owner reads their photos; a staff read takes the admin gate |
| `/api/requests` | customer | customer | self |  |
| `/api/requests/[requestId]/additional-items` | customer | customer | self |  |
| `/api/requests/[requestId]/approve-international` | customer | customer | self |  |
| `/api/requests/[requestId]/approve-quote` | customer | customer | self |  |
| `/api/requests/[requestId]/partial-refund` | customer | customer | self |  |
| `/api/requests/[requestId]/quote` | admin | admin | any | admin action on the customer prefix; routeAuth classifies it admin via an exact entry |
| `/api/requests/[requestId]/refund` | customer | customer | self |  |
| `/api/requests/[requestId]/request-new-quote` | customer | customer | self |  |
| `/api/requests/[requestId]/shipment-status` | admin | admin | any | admin action on the customer prefix; routeAuth classifies it admin via an exact entry |
| `/api/requests/[requestId]/status` | admin | admin | any | admin action on the customer prefix; routeAuth classifies it admin via an exact entry |
| `/api/send-email` | admin | admin | any |  |
| `/api/support/[ticketId]/message` | customer | customer | self |  |
| `/api/tracking/[trackingId]` | public | public | none |  |
| `/api/user/age-verification` | customer | customer | self |  |
| `/api/user/consent` | customer | customer | self |  |
| `/api/user/data` | customer | customer | self |  |
| `/api/user/erase` | customer | customer | self |  |
| `/api/user/export` | customer | customer | self |  |
| `/api/user/grievance` | customer | customer | self |  |
| `/api/user/password` | customer | customer | self |  |
| `/api/webhook` | public | public | none |  |
| `/api/whatsapp/test` | admin | admin | any |  |

