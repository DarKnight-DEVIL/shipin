# ShipIN Architecture & Documentation

## Project Overview

ShipIN is an international shopping forwarding platform built on **Next.js 16 (App Router)** with **React 19**, **TypeScript**, and **Firebase**. It handles requests, quotes, payments, shipments, warehousing, and admin operations.

---

## Folder Structure

```
src/
├── app/                    # Next.js App Router pages + API routes
│   ├── (platform)/         # Customer-facing layout group
│   ├── admin/              # Admin portal pages
│   ├── api/                # REST API routes (all wrapped in withErrorHandler)
│   ├── login/              # Auth page
│   └── track/              # Public tracking page
├── components/             # Reusable UI components
│   ├── ui/                 # Shared primitive components
│   ├── address/            # Address-related components
│   ├── checkout/           # Checkout flow components
│   └── ...
├── config/                 # Static configuration (payments, pricing, env)
│   ├── env/index.ts        # Centralized environment variable access
│   ├── payments.ts
│   ├── pricing.ts
│   └── shippingDestinations.ts
├── features/               # Feature-based business logic modules
│   ├── addresses/          # Address domain (services, types)
│   ├── admin/              # Admin domain (hooks, services)
│   ├── auth/               # Auth domain (hooks, types)
│   ├── checkout/           # Checkout domain (services, types)
│   ├── finance/            # Financial operations (fee calc, refunds)
│   ├── notifications/      # Notification services & hooks
│   ├── payment/            # Payment processing
│   ├── requests/           # Request lifecycle management
│   ├── shipments/          # Shipping & tracking
│   ├── support/            # Support ticket handling
│   ├── users/              # User profile & preferences
│   └── wallet/             # Wallet & balance management
├── hooks/                  # Shared client-side hooks
├── lib/                    # Core utilities (auth, API clients, Firebase)
├── styles/                 # Consolidated CSS modules
├── stores/                 # Zustand stores
├── types/                  # Canonical TypeScript interfaces
└── utils/                 # Pure utility functions (errors, formatters)
```

---

## Key Design Decisions

### 1. Error Handling — `withErrorHandler` Pattern

All API routes wrap their handlers in `withErrorHandler` from `@/utils/errors`. This:

- Catches all errors uniformly
- Converts them to `ShipINError` instances via `toShipINError()`
- Serializes a consistent JSON shape `{ error, code }` without leaking internal details
- Logs the error with its code for server-side debugging

**Use it everywhere:**

```typescript
export const POST = withErrorHandler(async (request, context) => {
  // Your handler logic here
  throw new ValidationError("Missing required field");
  throw new NotFoundError("Request");
  throw new AuthenticationError();
});
```

### 2. Feature-Based Architecture (`src/features/`)

Each feature folder is a self-contained domain slice:

- `index.ts` — barrel export
- `types/` — domain-specific interfaces
- `services/` — pure business logic / data-fetching functions
- `hooks/` — React hooks wrapping services

Import from the barrel:

```typescript
import { createRequest, getRequests } from "@/features/requests";
import { getWalletBalance, creditWallet } from "@/features/wallet";
```

### 3. API Clients (`src/lib/`)

| Client          | Purpose                                      |
| --------------- | -------------------------------------------- |
| `apiFetch()`    | Base factory for authenticated fetch calls   |
| `customerApi()` | Customer-facing route authentication         |
| `adminApi()`    | Admin routes with elevated MFA session check |

### 4. Environment Variables (`src/config/env/index.ts`)

Centralized, validated env access:

- **Server-only vars**: Firebase Admin keys, PayPal secrets, R2 credentials
- **Client vars**: Prefixed `NEXT_PUBLIC_`, safe for browser bundle
- **Optional vars**: Have defaults or no validation

```typescript
import { serverEnv, clientEnv } from "@/config/env";
const paypalSecret = serverEnv.PAYPAL_CLIENT_SECRET;
```

### 5. State Management

No global client state library. Server state is fetched per view with Firestore
listeners (`onSnapshot`) and local UI state stays in component hooks — the
Zustand layer that once lived in `src/stores/index.ts` was imported by nothing
and has been deleted. If cross-page caching is ever needed, prefer React
`cache` + Firestore listeners over re-introducing a store.

---

## Operational Layers — Load Balancing, Caching, Read Scaling, Queues, Rate Limiting

Production runs on **Vercel serverless functions** (`apps/web/vercel.json` pins
`regions: ["bom1"]`), so several classic infrastructure layers are provided by
the platform rather than by code in this repository. This section records what
each layer actually is here, where it lives, and the one real gap.

| Layer          | Here                                                                                                                            | Where                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Load balancing | Vercel's edge network in front of regional, stateless functions                                                                 | `apps/web/vercel.json`, `apps/web/next.config.ts`                                              |
| Caching        | **No application read cache.** Redis holds rate limits, idempotency records, the MFA denylist and metrics — never query results | `src/lib/redisRateLimiter.ts`, `src/lib/idempotency.ts`, `src/lib/mfaDenylist.ts`              |
| Read scaling   | Managed Firestore, cursor-paginated/bounded queries, declared indexes, analytics counters instead of scans                      | `src/lib/adminPagination.ts`, `firestore.indexes.json`, `src/lib/analytics/requestCounters.ts` |
| Queues         | Transactional outbox + cron drain (not a broker)                                                                                | `notificationOutbox`, `/api/admin/notifications/outbox/drain`                                  |
| Rate limiting  | Shared Redis sliding window, per-purpose policies, HTTP 429 + `Retry-After`                                                     | `src/lib/rateLimiter.ts`, `src/lib/redisRateLimiter.ts`, `src/config/constants.ts`             |

### 1. Load balancing and statelessness

Every route is an independent function invocation behind Vercel's edge. Handlers
hold no session or file state: identity comes from Firebase Auth, data from
Firestore, R2 and Redis. `next.config.ts` sets `output: "standalone"` **only**
when `VERCEL` is unset, so the `server.js` that `npm start` runs is the
self-hosted path, not production.

Two consequences worth knowing:

- **No process manager.** PM2 cluster mode has nothing to cluster here; there is
  no long-lived Node process to fork. Scaling is per-invocation concurrency.
- **Single region (`bom1`).** A bad deploy is recovered with `vercel rollback`
  (a promotion, not a rebuild — see `docs/OPERATIONS.md` §3), not by shifting
  traffic between regions. Multi-region failover would be a deployment-
  architecture change, not a configuration tweak.

### 2. Caching — the one real gap

**There is no application read cache.** Every dashboard and admin read goes to
Firestore; Redis holds only what the table above lists, never a query result.

Why it has not been added yet:

1. **Invalidation is a correctness risk, not a performance detail.** Cached
   responses must be scoped per user/admin, and `/api/user/erase` already deletes
   ledger rows; a cache would need the same cascade or erased customers keep
   showing their old data.
2. **A stale money value looks exactly like a bug the reconcilers exist to
   catch.** `POST /api/admin/payments/reconcile` and
   `POST /api/admin/wallet/invariants` both treat Firestore as the source of
   truth; a second copy that can disagree undermines them.
3. **No measured volume.** Until `ADMIN_READ_METRICS` reports real numbers, a
   cache would be an optimisation for a problem nobody has measured.

Decision rule: add a cache only when **measured** documents/day is material
against Firestore cost/latency **and** invalidation can be wired to every writer
of the cached data. See §6 for the measurement instrument.

### 3. Read scaling

Firestore is fully managed; there is no replica set to configure. The work here
is query shape:

- **Bounded reads.** `check:firestore-list-caps` reports every declared bounded
  read (visible, pagination and internal), so no route reads a collection to
  exhaustion.
- **Cursor pagination.** `parseAdminPageParams`/`toAdminPage`
  (`src/lib/adminPagination.ts`) serve `?limit`/`?cursor` pages with
  `ADMIN_PAGE_DEFAULT = 100`, `ADMIN_PAGE_MAX = 200`.
- **Declared indexes.** `firestore.indexes.json` is checked by
  `check:firestore-indexes`, which fails when a filtered query has no composite
  index declared.
- **Counters instead of scans.** `analytics/current`, `analyticsMonthly/{YYYY-MM}`
  and `analyticsCustomers/{uid}` are maintained by `requestCounterDelta()` +
  `applyRequestCounterDelta()` inside the caller's transaction; migration 009
  backfills them and `npm run check:analytics-counters` verifies stored counts
  against a fresh scan.

Read budget per mount (from the actual query limits; documents, not queries):

| Path                               | Budget                        | Notes                                                       |
| ---------------------------------- | ----------------------------- | ----------------------------------------------------------- |
| Admin requests / customers / users | 100 docs/page (200 max)       | customers adds chunked wallet `in` reads (30 ids per query) |
| Customer requests list             | ≤ 200 docs                    | `REQUEST_SUBSCRIPTION_LIMIT`                                |
| Notification bell                  | ≤ 30 docs                     | mounted on every signed-in page                             |
| Support thread                     | ≤ 100 tickets, ≤ 200 messages | `SUPPORT_TICKET_LIMIT`, `SUPPORT_MESSAGE_LIMIT`             |
| Order detail                       | 1 doc                         | single-document listener                                    |
| Analytics summary                  | 1 doc                         | the counters above                                          |

### 4. Queues — outbox + cron, not a broker

Notifications are queued in a **transactional outbox**: the row is written in the
same Firestore transaction as the state change that caused it, so a settled
payment cannot produce a receipt without a queued row (or vice versa).

- `deliverNotificationOutboxEntry()` attempts delivery immediately; a failure
  leaves the row queued for the cron instead of failing the request.
- `.github/workflows/notification-outbox-cron.yml` drains the outbox hourly at
  `:23`; `notificationOutboxDead` holds entries whose delivery failed
  permanently.
- `cron-watchdog.yml` runs every 15 minutes and `/api/health` surfaces cron
  freshness, so a missed drain is visible rather than silent.

Captures PayPal has not decided are queued too: `PAYMENT.CAPTURE.PENDING` writes
`paypalPendingCaptures/{captureId}` (first `receivedAt` wins, so a redelivery
cannot restart the clock), the final COMPLETED/DENIED/REFUNDED delivery resolves
the row, and the daily reconciliation reports anything still pending after 24
hours. Before this queue existed, a PENDING capture was acknowledged and dropped
— a charge PayPal later resolved without a COMPLETED delivery existed only in
PayPal's dashboard.

Money jobs follow the same cron shape rather than a queue: `paypal-sweep`
(hourly, settles orders PayPal captured but the app never recorded),
`paypal-reconcile` (daily, reports order↔request drift and returns 409),
`wallet-invariants` (nightly, `balance == Σ ledger`, `reserved == Σ holds`),
`expire-quotes`, `analytics-drift`.

Trade-off: this is **poll-based**, so a failed send can wait up to one cron
interval, and there is no broker to operate or to lose messages in. PDFs
(`src/lib/pdf/`) are still generated in-request; they are the most likely future
candidate for the outbox pattern if label generation ever becomes slow.

### 5. Rate limiting

`@upstash/ratelimit` **sliding window** (not a fixed-window counter, so the
window-boundary burst is smoothed), backed by Upstash Redis so limits hold across
instances and regions:

| Policy              | Limit   | Used for                              |
| ------------------- | ------- | ------------------------------------- |
| `WEB_RATE_LIMIT`    | 100/min | page requests                         |
| `API_RATE_LIMIT`    | 30/min  | API routes                            |
| `STRICT_RATE_LIMIT` | 10/min  | sensitive operations                  |
| `LOGIN_RATE_LIMIT`  | 15/min  | sign-in (shared by a household/CGNAT) |

Each policy has its own Redis bucket keyed by client IP. Over-limit requests get
HTTP 429 with `Retry-After`.

Failure policy is deliberate: a missing store in production **fails closed**
(`/api/health` reports `degraded`), while a store **error** returns `unavailable`
and the proxy fails open — a Redis outage must not lock every user out. Repeated
store failures cross a threshold and page the operator webhook once. The E2E
disable switch needs a second acknowledgement variable so a copied environment
cannot disarm production limits by accident.

### 6. Measuring before adding a cache

`ADMIN_READ_METRICS` (off by default) records how many Firestore documents the
admin list routes read, so the cache decision is made from numbers:

```bash
# Volume and average page fullness per route, one line per route per day:
npm run report:admin-read       # last 14 days
npm run report:admin-read -- 7  # last 7 days
```

`scripts/admin-read-report.mjs` SCANs `shipin:admin-read:*`, HGETALLs each hash
and prints `requests`, the scaled estimate, `docs`, `docs/req`, `limit` and page
fill. Each daily hash holds `requests`, `docs` and `limit`; recording is sampled
at `ADMIN_READ_METRICS_SAMPLE_RATE` (default 0.1), keys expire after 14 days, and
a Redis failure never fails the page. Enabling the flag without Upstash is the
one case that is not silent: the first attempt logs a single warning per process
naming the missing variable, so a zero-row report is distinguishable from an
idle console. Scale `requests` by `1 / rate` for total volume; the
docs-per-request ratio is already unbiased.

### 7. Invariants for any future cache

- **Firestore stays the source of truth.** A cache is derived data, never the
  thing a transaction reads to decide whether money moved.
- **Invalidate on every write and on erasure.** TTL is a backstop, not the
  strategy.
- **Never cache balances for a decision.** `processWalletPayment` and
  `settleMainPayment` must keep reading inside their transactions.

---

## Naming Conventions

| Element           | Convention           | Example                              |
| ----------------- | -------------------- | ------------------------------------ |
| Pages/directories | kebab-case           | `wallet/topup/`                      |
| Components        | PascalCase files     | `InspectionPhotoGallery.tsx`         |
| Services          | camelCase            | `quoteCalculator.ts`                 |
| Hooks             | `use*` prefix        | `useNotificationSettles.ts`          |
| Types             | PascalCase, singular | `UserProfile`, `RequestListResponse` |
| Constants         | UPPER_SNAKE_CASE     | `PRICING.FREE_SERVICE_LIMIT`         |
| API route exports | named exports        | `export const GET = ...`             |

---

## Adding a New Feature

1. Create `src/features/<name>/index.ts` (barrel)
2. Create `src/features/<name>/types/index.ts` (domain types)
3. Create `src/features/<name>/services/*.ts` (business logic)
4. Create `src/features/<name>/hooks/*.ts` if you need React hooks
5. Export everything from `index.ts`
6. Wire up API routes under `src/app/api/<name>/` using `withErrorHandler`

---

## Testing & Linting

```bash
npm test              # Vitest: the default suite
npm run test:shuffle  # the same suite in random order
npm run lint          # ESLint
npm run typecheck     # tsc --noEmit, app + scripts projects
```

Tests co-locate with source (`*.test.ts`, `*.test.tsx`): a route's tests sit
beside its `route.ts`, a lib module's beside the module. The default config runs
`src/**` and `scripts/**` in the Node environment, and stubs `server-only` so
server modules can be imported directly. Assertions are plain Vitest; DOM
suites opt into happy-dom and load jest-dom only when a `window` exists.

Some suites need their own runtime, so they are separate commands rather than
part of `npm test`:

| Command                            | Covers                                                                                                 | Needs                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `npm run test:rules`               | Firestore rules plus the money paths they gate (`tests/rules`)                                         | Firestore emulator                                                                                  |
| `npm run test:admin`               | Admin contract and contention suites (`tests/admin-contract`)                                          | Firestore + Auth emulators                                                                          |
| `npm run test:contract`            | Live contract checks: PayPal sandbox bodies/shapes, R2 upload, presign and expiry (`tests/contract`)   | Sandbox and bucket credentials (`PAYPAL_CONTRACT_*`, `R2_CONTRACT_*`); the suites skip without them |
| `npm run test:coverage`            | Default suite with per-glob coverage floors; a failed threshold is explained per file                  | —                                                                                                   |
| `npm run test:coverage:components` | Coverage for `src/components`                                                                          | —                                                                                                   |
| `npm run test:e2e`                 | Playwright specs in `playwright-test/tests` (smoke, checkout, refunds, accessibility, staging posture) | Built app — Playwright runs `npm run build && npm start`                                            |

Coverage floors live in `coverage-thresholds.mjs`, not in prose;
`check:coverage-globs` rejects a family floor weaker than the global one,
`check:compliance-tests` requires a test beside every `src/lib/compliance`
module, and `check:money-globs` fails when money code falls outside every
stricter floor. CI runs those with the suite.

No test count is recorded here on purpose — it changes with every commit. Green
`npm test` on the branch is the claim that matters.

---

## Deployment

Build target: `standalone` (Vercel optimal). Required build-time env vars are validated by `src/config/env/index.ts` — missing required vars fail the build immediately.

```

```
