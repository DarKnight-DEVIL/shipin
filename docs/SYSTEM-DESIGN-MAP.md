# System design terms → ShipIN, mapped

A companion to the glossary of 30 infrastructure terms. For each: what ShipIN
actually does, where it lives in the code, and — where it matters — the gotcha
that applies to this codebase rather than in general.

Three verdicts appear throughout, and the distinction is the useful part:

- **Built** — we wrote it and it is the only implementation.
- **Delegated** — a platform does it (Vercel, Firebase, Cloudflare). We choose
  configuration, not mechanism.
- **Not used** — deliberately absent, with the reason.

---

## 1. Compute, delivery and edge

**Kubernetes — Not used.** Deployment is Cloudflare Workers (OpenNext). `next.config.ts`
drops `output: "standalone"` when `VERCEL=1` so Vercel's own builder emits one
function per route instead of running the traced tree as a single process. The
standalone artefact exists for self-hosting and for `npm start`, and the E2E
suite drives it (`scripts/e2e-local.mjs`). No cluster, no probes to misconfigure.

**Serverless compute — Delegated (Cloudflare Workers).** Consequences we design
around rather than fight: no in-memory state survives an invocation, which is
why rate limits use the shared Redis store and why caches are explicitly
per-instance and best-effort (`redisRateLimiter.ts`, `trackingSync.ts`).

**CI/CD — Built.** `.github/workflows/ci.yml` is the gate: typecheck, lint,
unit + coverage floors, Firestore rules under the emulator, admin-contract
suites, E2E against a production build, bundle budgets, money-path coverage
globs, orphan modules, workflow YAML. A red build blocks merge. The failure
mode worth naming is the one this repo hit twice: a gate that exists but is not
wired in — `check:orphan-modules` and `check:firestore-indexes` were scripts
nobody ran until they moved into CI.

**Load balancer — Delegated.** Nothing to configure. The relevant consequence is
that no request may depend on landing on the same instance: MFA sessions carry a
signed cookie, idempotency claims live in Redis with `SET NX`, and per-instance
caches are documented as caches, not state.

**CDN — Delegated (Cloudflare edge), with policy written by hand.** Prerendered
pages ship `s-maxage=31536000` (`proxy.ts`), and every authenticated or
personalised response is `Cache-Control: no-store` — the API routes set it, and
`src/proxy.ts` does not add cacheability. The glossary's "user A sees user B's
page" bug is structurally avoided: nothing cookie-dependent is cacheable.

**Caching — Built, at three layers.** Static pages via CDN; in-process caches for
the two expensive reads — the tracking request lookup (20 s,
`trackingSync.ts:TRACKING_LOOKUP_CACHE_TTL_MS`) and the carrier sync itself
(15 min, `TRACKING_CACHE_TTL_MS`); Redis only for rate-limit counters, not for
data. Both in-process caches are TTL-only, bounded (`MAX_TRACKING_LOOKUP_ENTRIES
= 500`), and never cache misses. Measured cost of the lookup cache: 172.6 rps
with it, 129.0 without (`docs/LOAD-TESTING.md`).

**Forward proxy vs reverse proxy — Reverse, in-process.** `src/proxy.ts` is
Next 16's middleware: TLS/HSTS enforcement, CSP with per-request nonce, CORS,
body ceiling, rate limiting, `X-Request-Id`. It is not a general proxy — no
upstream routing — but it is the reverse-proxy hook this app has. There is no
forward proxy: outbound calls go direct, bounded by `src/lib/http.ts` (timeout +
retry).

**Firewall — Delegated at L3/L4, Built at L7.** The platform handles network
access; the application's deny-by-default lives in `firestore.rules` (35 allow
rules, 119 emulator tests) and in per-route authorisation. Note what is *not*
configured: there is no WAF and no egress allow-list. Both are reasonable for a
single deployment with no server fleet, and both would be the first additions if
this became a multi-service system.

**API gateway — Built as three pieces.** `src/proxy.ts` (front door: rate limit,
body cap, headers), `src/config/routeAuth.ts` (classification table, asserted at
boot — an unclassified route fails the build), and per-route handlers (auth,
zod validation, envelope). The glossary's warning — "services must still
authorise, never trust the gateway header" — is exactly the design: the
classification only decides whether a bearer token must be *present*; each
handler verifies it.

**Rate limiting — Built.** Token-bucket-shaped budgets per purpose
(`rateLimiter.ts`: web/api/strict/login/tracking), backed by Upstash Redis when
configured and an in-memory limiter otherwise. Keying follows the glossary's
advice: verified Firebase uid first, IP second, and an unverifiable token falls
back to the address bucket rather than minting a fresh one
(`src/lib/rateLimitSubject.ts`). Failures are loud: a sustained store outage
escalates one deduplicated alert (`redisRateLimiter.ts`), and `/api/health`
reports the degraded state.

**Sidecar — Not used.** No mesh, no injected proxies. With one Next.js
deployment there is nothing to instrument mesh-wide; the observability that
matters (structured JSON logs, `/api/health`, error fingerprints) is in-process.

---

## 2. Data, storage and consistency

**ACID — Built where money moves.** Firestore transactions cover the paths that
cannot be partially applied: wallet debit/credit, refund completion, partial
refund acceptance, payment settlement. Contention is proven, not assumed —
`tests/admin-contract/contention.contract.test.ts` runs 10 parallel writers and
asserts exactly 5 of 10 debits succeed, one claim winner, and exact sums.

The honest caveat: Firestore transactions are per-document-set optimistic
transactions, not a serializable RDBMS. Anything spanning documents outside the
transaction is handled by state machines and re-verification instead.

**Consistency vs eventual — Mixed, by design.** Firestore gives strong
consistency for single-document reads and eventual behaviour for queries across
collections. Where "write then read" would look like data loss, the app either
re-reads after settle (`/api/admin/payments/reconcile`) or relies on an
idempotency key so a duplicate write is a no-op (`src/lib/idempotency.ts`). The
webhook is the clearest case: PayPal may retry for days, so settlement re-reads
the request state inside the transaction rather than trusting the event's
payload.

**Database design — Firestore documents, with the discipline of a relational
schema.** Denormalised fields on `requests` (customer name, quote, tracking) to
keep the admin list to one read; composite indexes declared in
`firestore.indexes.json` and asserted by `check:firestore-indexes`; every list
read bounded and declared (33 declarations enforced by
`check-firestore-list-caps`); migrations 001–007 use expand → migrate →
contract, and all seven are applied and idempotent.

The N+1 gotcha lives here in reverse: the tempting bug is a loop issuing
`getDoc` per row, so list endpoints read snapshots once and project in memory
(`reconcile/route.ts`, admin lists with pagination).

**S3 (object storage) — Delegated (Cloudflare R2), with the IDOR guard written
by hand.** Keys are `inspection/<requestId>/<uuid>.<ext>`; reading one requires
request ownership or admin (`src/lib/r2Access.ts`); presigned URL lifetimes are
per purpose in `src/lib/r2UrlPolicy.ts` (inspection 60 min, shipping label 15),
derived from the key prefix rather than chosen by the caller. Uploads are
content-type and size validated before the signed PUT. The nightly Firestore
snapshot also lands here (`scripts/backup/firestore-backup.ts`).

Inspection clips use the same `inspection/<requestId>/` prefix and the same
presigned read, so ownership and TTL come from the photo path; only the write
differs. The browser PUTs the bytes directly to R2 (`/api/r2/upload-url`),
because a 100 MB clip cannot pass through a serverless function, and the clip is
stored untranscoded — playback depends on the operator supplying MP4/H.264 or
WebM, since there is no transcoder in this deployment.

**SQS — Not used.** Asynchronous work is GitHub Actions crons (sweep, reconcile,
retention purge, quote expiry, invariants) plus the PayPal webhook. That is the
right size for this traffic: a managed queue would add a consumer to deploy and
monitor for work that runs hourly at most. The idempotency requirement the
glossary names is met at the job level — every cron is safe to run twice.

**Elasticsearch — Not used.** Search is Firestore equality/range queries over
indexed fields; the datasets are small (tens to low thousands of documents) and
the queries are known. It would become worthwhile at full-text search over
support tickets or log analytics, and the glossary's warning applies then: it
would be a derived index, never the source of truth.

---

## 3. Architecture and communication

**Microservices — Not used; modular monolith, deliberately.** One Next.js
application organised by feature (`src/features/*` with client/hooks/services
layers), one database, one deploy. The glossary's "distributed monolith" trap is
exactly what a premature split would have produced here: the payment path
touches requests, orders, wallets and refunds in one transaction.

**REST — Built.** Resource-shaped paths under `src/app/api`, verbs as methods,
status codes that mean something (401 vs 403 vs 409 vs 422 appear distinctly),
`{ success, error, code }` envelopes, `no-store` on everything personal.
Idempotency keys on the write paths that matter: `POST /api/requests`,
`/api/addresses`, `paypal/create-order`, `payment/complete-wallet`,
`admin/wallet/credit`, the webhook.

**GraphQL — Not used.** The clients are first-party (one web app) and their data
needs are known, so the flexibility GraphQL sells is not being bought. The cost
side of the glossary entry — resolver-level authorisation on every field, query
cost limits — is real and would have to be built.

**Message queues — Not used** (see SQS). The webhook is the one at-least-once
producer, and it is idempotent by construction: settlement is keyed by order id
and re-checks request state inside a transaction.

**Kafka / RabbitMQ — Not used.** No event streaming, no fan-out to independent
consumers, and no per-message routing needs. If audit/compliance ever needs
replayable history, Kafka is the shape to reach for; today the audit log is a
Firestore collection.

**WebSockets — Not used; realtime is delegated to Firestore listeners.**
`onSnapshot` in `src/features/notifications/client` gives server push without a
socket to keep alive, and the glossary's horizontal-scale problem (fan-out
across instances) belongs to Google, not to us. The bounds are ours: the
subscription is limited to `NOTIFICATION_FEED_LIMIT`, so the unread badge is
"unread within the newest window", not a global count.

**Polling — Minimal and cache-backed.** The tracking page fetches on mount and on
user refresh; there is no interval loop, so no thundering herd and no jitter
problem to solve. What keeps it cheap is the pair of caches above: a refresh
costs one Firestore read at most every 20 s, and a carrier call at most every
15 min per shipment. Delivered shipments stop syncing entirely
(`tracking.syncPaused`).

---

## 4. Engineering practice and the rest

**Cherry-picking — Process, not code.** The repo's convention is fix-forward:
migrations document why 002–006 have no `down`, and only 001 is reversible.
Where a fix must reach two branches, `git cherry-pick -x` is the right form so
the origin SHA survives in the message — this deployment does not maintain
parallel release branches, so it has not been needed.

**Encryption — Delegated for transport and storage, built for tokens.**
TLS/HSTS (`securityHeaders.ts`, `proxy.ts`), Firebase encryption at rest, R2
server-side encryption. What is ours: HMAC-signed public artefacts — tracking
tokens and unsubscribe links (`trackingToken.ts`, `privacy/unsubscribeToken.ts`)
— purpose-scoped secrets, constant-time comparison, and single-use email
verification links whose signature covers uid + address + version. The glossary
gotcha ("keys in a client bundle") is enforced mechanically: only `NEXT_PUBLIC_*`
reaches the browser, and those hold no secret.

**SFTP — Not used.** Nothing exchanges batch files. If India Post ever requires
it, the plan is a scheduled pull with checksum verification and an idempotent
importer keyed on the carrier's own id — not "drop a file in a folder".

**TensorFlow — Not used, and no ML is planned inside a request path.** The one
data-driven feature is the admin analytics dashboard, which is aggregation over
Firestore, not inference. The glossary's warning stands as a rule: training or
model serving would be a separate job, never a route handler.

---

## The pattern across all thirty

ShipIN is a single stateless application on a managed platform, with a
relational discipline applied to a document database and the money paths written
as if the platform could vanish mid-request. Almost every term above resolves to
one of two answers: **delegated to the platform** (Kubernetes, load balancer,
CDN, SQS, WebSockets) or **built small and bounded** (rate limiting, caching,
idempotency, transactions). The terms that would need real design work to adopt
— Kafka, Elasticsearch, microservices, GraphQL — are also the ones this
workload does not need yet, and each entry above says what would change that.
