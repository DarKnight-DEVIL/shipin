# 01 — Security requirements

The standards this application must meet, and where each one is enforced. Status
is judged against the code as of the last full audit; every "met" links to the
file that proves it. Requirements that belong to the operator rather than the
code are marked **operator** and tracked in `04-SECURITY-CHECKLIST.md`.

## Authentication

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| A1 | Customers authenticate with Firebase Auth; every API call carries a verified ID token | Met | `src/lib/auth.ts` (verifyIdToken + revocation check) |
| A2 | A suspended, banned, disabled or deleted account is refused on its **next request**, not when its token expires | Met | `src/lib/accountStatus.ts`, per-request profile read in `src/lib/auth.ts` and `src/lib/adminAuth.ts` |
| A3 | Admins pass App Check → token → profile → role → MFA elevation, in that order | Met | `src/lib/adminAuth.ts` |
| A4 | Admin MFA is mandatory: no admin route without a verified TOTP/backup-code proof or a short-lived elevation session | Met | `src/lib/adminAuth.ts`, `src/lib/mfaSession.ts` |
| A5 | MFA secrets never leave the server; enrollment has an attempt lockout | Met | `src/lib/mfaSecrets.ts`, verify route lockout (`TOTP_VERIFY_LOCKED` 429) |
| A6 | Email-verification overrides and account deletions require a written reason and are audited | Met | `src/app/api/admin/users/[uid]/verify-email`, `.../delete` |
| A7 | Passwords are checked against breach corpora before acceptance, with only the hash suffix sent | Met | `src/app/api/auth/password-leak-check`, HIBP suffix server-side |
| A8 | Sessions live in HttpOnly, SameSite=Strict, Secure cookies | Met | `src/lib/mfaSession.ts`, `src/lib/pageSession.ts`, `src/lib/securityHeaders.ts` |

## Authorization

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| Z1 | Every route is classified (public / customer / admin) at build time; an unclassified route fails the build | Met | `src/config/routeAuth.ts`, `src/config/apiRoutes.generated.ts`, `src/instrumentation.ts` |
| Z2 | Admin routes verify the role server-side on every call; client guards are convenience only | Met | `src/lib/adminAuth.ts` |
| Z3 | Firestore rules enforce ownership per document; admin claims are verified via `get()` on the users doc | Met | Any collection's rules are covered in `tests/rules/` (emulator-backed; run with `npm run test:rules`) |
| Z4 | Object access (inspection photos) is re-authorised per request against the request owner or an admin | Met | `src/lib/r2Access.ts` |
| Z5 | Money-moving routes refuse half-settled states | Met | `src/lib/paypal/settleRefund.ts` (`PAYPAL_PORTION_OUTSTANDING`) |
| Z6 | Single-operator shop: one `role === "admin"` level, no scope matrix | Met (decided) | `src/lib/adminAuth.ts`; scoped roles were built and removed as dead code |

## Money integrity

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| M1 | PayPal webhooks are verified fail-closed; an unverified signature never mutates state | Met | `src/app/api/webhook/route.ts` |
| M2 | Order creation, capture and request creation are idempotent | Met | `src/lib/idempotency.ts`, keys on `POST /api/requests`, `/api/addresses` |
| M3 | Captures are verified server-side before any goods state changes | Met | `src/app/api/paypal/capture-order`, `src/lib/paypal/capturePayPalPayment.ts` |
| M4 | A refund settles both portions (wallet + PayPal) in one transaction; a repeated transaction id is refused | Met | `src/app/api/admin/requests/[requestId]/refund/settle`, duplicate → 409 |
| M5 | Wallet credit is admin-issued only; customers cannot top up | Met | `/wallet` is a statement page; credit via `/api/admin/wallet/credit` |
| M6 | Reconciliation distinguishes "checked and clean" from "checked nothing" | Met | `checkedTotal` + `noActivity` in the reconcile verdict |
| M7 | Money arithmetic never floats: integer minor units or explicit rounding helpers | Met | `src/lib/money.ts`, `src/lib/moneyMode.ts` |
| M8 | Pending captures are swept or abandoned; nothing stays `capturePending` forever | Met | `src/lib/paypal/sweepPendingPayments.ts`, `paypal-sweep-cron.yml` |

## Input handling

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| I1 | Every route body is zod-validated with bounded fields | Met | `src/lib/validation.ts` |
| I2 | Uploads are magic-byte checked (JPEG/PNG/WebP), size-bounded, and stored under server-generated keys | Met | `src/app/api/r2/upload/route.ts` |
| I3 | Outbound HTTP is https-only and refuses loopback/private/link-local (incl. cloud metadata) | Met | `src/lib/http.ts` `assertOutboundUrl` |
| I4 | The one `dangerouslySetInnerHTML` escapes `<` so JSON-LD cannot break out | Met | `src/lib/seo/structuredData.ts` |
| I5 | CSV exports neutralise spreadsheet formula prefixes (`=`, `+`, `-`, `@`) | Met | `src/app/api/admin/reports/[type]` `csvField` |
| I6 | List reads are bounded (pagination limits) everywhere | Met | `src/lib/adminPagination.ts`, route-level limits |

## Secrets & tokens

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| S1 | No secret is reachable from the client bundle (`clientEnv` vs `serverEnv` split) | Met | `src/config/env/` |
| S2 | Session/HMAC secrets are length-enforced at boot; production exits 1 below 32 chars | Met | `src/config/env/production.ts` |
| S3 | Cron endpoints authenticate by HMAC over timestamp + body | Met | `src/lib/cronAuth.ts` |
| S4 | Public artifact tokens are HMAC-signed and compared in constant time | Met | `src/lib/trackingToken.ts`, `src/lib/stableHash.ts` |
| S5 | `.env*` files never ship in the standalone artifact | Met | `apps/web/standalone-output-excludes.mjs` |
| S6 | Credentials rotate on a schedule with a drift check | Met (operator) | `.github/workflows/credential-rotation-check.yml` |

## Logging & monitoring

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| L1 | Logs are structured JSON with PII redaction at a single choke point | Met | `src/lib/logger.ts` (`serialize()`) |
| L2 | Every request carries a correlation id that the client cannot forge | Met | `src/lib/requestContext.ts`, `src/proxy.ts` |
| L3 | Admin state changes land in an append-only audit log | Met | `src/lib/adminAudit.ts`; every mutating admin route calls `recordAdminAudit` — user management (role, block, delete, verify-email override, MFA reset), money (wallet credit/refund, refunds, broadcast, reports), and the request workflow (approve-international, purchase, shipment, tracking refresh, warehouse checklist/inspection/photos/storage-timer, additional items, shipment update). The six cron endpoints have no human actor and report via `system/*` documents instead |
| L4 | Client-side errors reach the server, deduplicated, with spike alerting | Met | `src/lib/clientErrorReporter.ts`, `src/lib/clientErrorMetrics.ts` |
| L5 | App Check rejection spikes page a human | Met | `src/lib/appCheckMetrics.ts` |

## Availability & abuse

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| V1 | Auth, email and notification surfaces are rate-limited on a shared store | Met | `src/lib/redisRateLimiter.ts`, `src/lib/notificationRateLimit.ts` |
| V2 | Store outage fails open (availability) but alerts and degrades `/api/health` | Met (decided) | `src/lib/redisRateLimiter.ts` |
| V3 | Outbound calls (email, carrier) are token-bucketed | Met | `src/lib/outboundRateLimit.ts` |
| V4 | E2E-only kill switches cannot disable limits on a production build | Met | `E2E_RATE_LIMITS_DISABLED_ACK` gate, `src/lib/redisRateLimiter.ts` |
| V5 | Boot fails hard when production would run without its required stores | Met | `src/config/env/production.ts`, `src/instrumentation.ts` |

## Data protection

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| D1 | Account erasure anonymises requests and the profile, deletes Auth last, and keeps an audit trail | Met | `src/app/api/user/erase` |
| D2 | Retention purge runs on a schedule with a cursor | Met | `src/app/api/admin/compliance/retention/purge`, `retention-purge.yml` |
| D3 | Backups are taken daily to R2 and **proven restorable** into the emulator | Met | `scripts/backup/firestore-backup.ts`, `scripts/backup/firestore-restore.ts` |
| D4 | Presigned URL lifetimes are per purpose and derived from the key prefix | Met | `src/lib/r2UrlPolicy.ts` |
| D5 | Consent and age gates are enforced server-side | Met | `src/lib/consent.ts`, `src/lib/compliance/` |
| D6 | Inspection photos are stored byte-for-byte; EXIF/ICC metadata is deliberately **not** stripped | Decided | `src/app/api/r2/upload/route.ts` — uploads are admin-only (`requireAdmin`), so the only metadata in the bucket is what the operator photographed; there is no untrusted-uploader vector. Residual exposure is the operator's own GPS/camera data reaching a customer through a presigned URL (60-minute TTL per D4) — controlled at the camera, not in code. Revisit with `sharp` before ever opening uploads to customers. The same decision covers inspection clips: `/api/r2/upload-url` mints a short-lived presigned PUT so the browser writes the clip straight to R2 (a 100 MB file cannot pass through a function), and the clip is stored byte-for-byte, never transcoded — HEVC `.mov` is refused rather than converted. The key reaches the request document only after a HEAD confirms the stored Content-Type and length |
