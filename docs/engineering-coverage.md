# Engineering concept coverage

A row-by-row mapping of the 111-concept backend/distributed-systems list onto
what ShipIN actually runs. It is an audit of this repository, not a checklist of
what a different architecture would need.

Status vocabulary:

- **In place** — implemented here, with the file or job that proves it.
- **Partial** — the property holds by platform behaviour or in one path, not as
  a general mechanism.
- **Gap** — absent, and absent matters for this product.
- **N/A** — the concept does not apply: the platform provides it, or the
  product has no such layer. The note names the equivalent.

Non-applicable rows are deliberately not scored: this is a Next.js monolith on
Vercel with Firestore, PayPal and Upstash — not a Kubernetes fleet. The
equivalents are named so a reviewer can see the intent was checked.

Related: `docs/PLAYBOOK.md` (15-layer status), `docs/ARCHITECTURE.md`,
`docs/OPERATIONS.md`, `docs/monitoring.md`, `docs/runbooks/`.

## The 111

| # | Concept | Status | Evidence | Gap / note |
|---|---|---|---|---|
| 1 | Rate limiting | In place | `lib/rateLimiter.ts`, `lib/redisRateLimiter.ts`; Upstash required at boot; api 30 / strict 10 / login 15 per 60 s | No per-plan quotas; one customer tier |
| 2 | Caching | In place | Vercel CDN for statics; `no-store` on personalised API responses; bounded tracking caches | No shared cache layer, by design |
| 3 | Load balancing | N/A | Vercel routes across function instances | Not self-managed |
| 4 | Reverse proxies | Partial | `apps/web/src/proxy.ts` — auth-presence, rate limit, CORS, CSP handling | Not a general proxy tier |
| 5 | API gateways | Partial | `proxy.ts` + `config/routeAuth.ts` + `config/routeClassification.ts` | No gateway product; per-route enforcement |
| 6 | CI/CD | In place | `.github/workflows/ci.yml`: secret scan, lint/typecheck, build+budget, tests, rules, migrations dry-run | Deploy itself is `.github/workflows/cloudflare-deploy.yml` |
| 7 | Docker | N/A | `output: "standalone"` + `scripts/prepare-standalone.mjs` for a non-Vercel host | No `Dockerfile` committed |
| 8 | Kubernetes | N/A | — | Managed platform |
| 9 | Service discovery | N/A | Provider endpoints from env (`config/env`) | No dynamic registry |
| 10 | Circuit breakers | In place | `lib/circuitBreaker.ts` (Redis-backed, fails open) wired into the WhatsApp send path; MFA denylist degraded window; alert/outbound timeouts | Money paths intentionally not covered — a payment call must never be skipped by a counter |
| 11 | Timeouts | In place | `fetchWithTimeout` (`lib/http.ts`), `AbortSignal.timeout` in mailer, App Check, Redis, India Post; `maxDuration` on 14 routes | — |
| 12 | Retries | In place | `fetchWithRetry` for idempotent calls; `apiFetch` replays once honouring `Retry-After`; outbox drain | Retries are bounded and idempotency-aware |
| 13 | Exponential backoff | In place | `calculateDelay` in `lib/http.ts`: `base·2^n`, capped, with jitter | — |
| 14 | Idempotency | In place | `lib/idempotency.ts` (Redis, per user+route), `paypalWebhookEvents` claim, `paypalRefundTransactions` registry, `captureClaim` | Fail-open for the record; transactions are the real guard |
| 15 | Message queues | Partial | Transactional outbox: `lib/notifications/outbox.ts` + hourly drain | No broker; not general-purpose |
| 16 | Pub/Sub | Gap | — | Cron + outbox cover the only fan-out today |
| 17 | Event-driven architecture | Partial | Outbox, PayPal webhook, cron sweeps | No internal event bus |
| 18 | Distributed transactions | Partial | Firestore transactions + same-transaction outbox write; PayPal settled via claims and reconciliation | PayPal cannot join a transaction |
| 19 | Saga pattern | Partial | Capture → settle → notify; refund settle; daily reconcile compensates drift | No saga engine or step log |
| 20 | Dead letter queues | In place | Outbox entries move to the dead-letter collection after 10 attempts with exponential backoff capped at 1 h (`lib/notifications/outbox.ts`); admin triage list + one-transaction resend shipped (`api/admin/notifications/dead-letters*`, PR #83) | No automatic aggregate alerting on the dead-letter count beyond the per-entry critical alert |
| 21 | Cron jobs | In place | 8 workflows: 7 jobs (quotes, outbox, reconcile, sweep, wallet invariants, retention, backup) plus `cron-watchdog.yml`, all writing `system/cronHeartbeats` | GitHub schedules are best-effort; the watchdog re-dispatches and alerts |
| 22 | WebSockets | N/A | No transport in the app | Console reads are request/response |
| 23 | Long polling | N/A | — | — |
| 24 | Server-sent events | Gap | — | Would help live admin status; not needed yet |
| 25 | Database indexing | In place | `firestore.indexes.json`, `check:firestore-indexes` | — |
| 26 | Query optimization | In place | List caps (`check:firestore-list-caps`), `docs/FIRESTORE_LIST_READS.md`, projections | — |
| 27 | N+1 queries | Partial | Per-request Firestore reads are bounded and projected; admin lists paginate | No detector or query budget in CI |
| 28 | Connection pooling | N/A | Firestore Admin SDK manages gRPC; serverless functions | — |
| 29 | Read replicas | N/A | Firestore is the read path | — |
| 30 | Sharding | N/A | Firestore partitions by key | Hot-document risk only on counters |
| 31 | Partitioning | N/A | — | — |
| 32 | Replication | N/A | Google-managed | Region choice is the knob |
| 33 | Leader election | Partial | Per-document leases: `captureClaim` (2 min), webhook claim takeover | Not cluster election |
| 34 | CAP theorem | N/A | Strong consistency within a Firestore region | Platform choice, not application code |
| 35 | Eventual consistency | In place | Heartbeats, reconcile, sweep, outbox drain; UI reads Firestore directly | Money decisions never rely on it |
| 36 | Optimistic locking | In place | `runTransaction` reads + conditional writes throughout money paths | — |
| 37 | Pessimistic locking | Partial | Firestore transactions serialize conflicting documents | No explicit row locks |
| 38 | Distributed locks | In place | Transaction-written claims with leases (`captureClaim`, `paypalWebhookEvents`) | Claim is the only lock type |
| 39 | Race conditions | In place | Claim-before-capture, `FieldValue.increment`, refund registry, transactional TOTP budget | Regression tests per path |
| 40 | Deadlocks | N/A | Firestore aborts and retries transactions | No application lock ordering |
| 41 | Memory leaks | Partial | In-memory limiters prune expired buckets; no long-lived process on Vercel | No soak test |
| 42 | Garbage collection | N/A | Node runtime | — |
| 43 | Thread safety | In place | Single-threaded event loop; shared state is Firestore/Redis | — |
| 44 | Backpressure | Partial | Rate limits, bounded request bodies, drain budgets (`WALLET_SWEEP_BUDGET_MS`, `maxDuration`) | No shedding by queue depth; rate limits are per client IP with no global budget or circuit breaker, so a surge spread across many IPs is not bounded at the edge |
| 45 | Autoscaling | N/A | Vercel functions | — |
| 46 | Horizontal scaling | In place | Platform-scaled, stateless handlers | State lives in Firestore/Redis |
| 47 | Vertical scaling | N/A | Platform | — |
| 48 | CDN | In place | Vercel edge; `immutable` year-long cache for `/_next/static` | — |
| 49 | Edge caching | In place | Static assets at the edge; personalised responses `no-store` | No edge compute cache |
| 50 | Cache invalidation | Partial | Immutable hashed filenames + TTLs; tracking caches bounded | No `revalidateTag` strategy (none used) |
| 51 | Feature flags | In place | `lib/featureFlags.ts` — Redis runtime switch (admin-toggled, audited, 30 s cache) over `FEATURE_FLAG_*` env defaults; admin routes under `api/admin/feature-flags`; wired to broadcast + the WhatsApp channel | Two flags exist; add more only when a surface needs a switch |
| 52 | Blue-green deployment | Partial | Vercel immutable builds + instant promotion is the same shape | Not practised or documented as such |
| 53 | Canary releases | Gap | — | No traffic split |
| 54 | Rolling deployments | N/A | Atomic deployment swap | — |
| 55 | Rollbacks | In place | `docs/runbooks/rollback.md`, `docs/OPERATIONS.md` §3 | Data migrations still not reverted |
| 56 | Health checks | In place | `GET /api/health`: store, crons, App Check, MFA denylist | Body is the contract, always 200 |
| 57 | Liveness & readiness | Partial | One probe endpoint; boot validation in `instrumentation.ts` refuses a broken config | No separate readiness gate in front of traffic |
| 58 | Monitoring | In place | `docs/monitoring.md`, `/api/health`, Sentry, Discord webhooks | Payment alerting still backlog |
| 59 | Logging | In place | `lib/logger.ts` structured JSON + redaction; request ids | — |
| 60 | Distributed tracing | Partial | Sentry `httpIntegration` with `tracesSampleRate` 0.1 in production (`sentry.server.config.ts`) spans inbound requests and outbound HTTP; request ids (`lib/requestContext.ts`) tie logs to errors | Firestore calls and cron internals are not spanned, sampling is 10%, and there is no OTel pipeline |
| 61 | Metrics | Partial | Health aggregates, App Check counters, Vercel analytics | No metrics backend or dashboards |
| 62 | Alerts | Partial | App Check spike, error tracking, cron failure webhooks, Sentry | Payment/email thresholds not wired |
| 63 | SLOs | In place | `docs/monitoring.md` — six objectives with targets, measurement and alert → runbook map | S1 has no historical rollup and S3 has no automated percentage; the monitor is configured by hand |
| 64 | SLIs | In place | Probe health, cron freshness, 5xx, drift checks | Latency SLI not measured |
| 65 | Error budgets | Partial | Policy written in `docs/monitoring.md` | Not automated; no burn-rate tracking |
| 66 | Observability | Partial | Logs + health + Sentry + docs | No tracing backend or metrics store |
| 67 | Secrets management | In place | Vercel env, GitHub secrets, no committed `.env`, TruffleHog, rotation doc §11 | Rotation is manual |
| 68 | IAM | Partial | Firebase Auth + `role === "admin"`; Firestore rules; admin MFA | Single operator, no finer scopes by design |
| 69 | OAuth | In place | Firebase Auth (Google sign-in), `lib/auth.ts` | — |
| 70 | JWT rotation | In place | Firebase ID-token refresh; the admin gate verifies with `verifyIdToken(token, true)` so revocation lands immediately (`lib/adminAuth.ts`); 12 h signed MFA session (`MFA_SESSION_TTL_MS`) + Redis denylist; cron HMAC timestamp bound | Customer routes read account state from Firestore instead of a revocation check |
| 71 | TLS | In place | Vercel/Firebase termination; HSTS `max-age=31536000; includeSubDomains; preload` in `lib/securityHeaders.ts`, applied by `proxy.ts` | — |
| 72 | Encryption at rest | In place | Firestore, R2, Vercel managed | No application-level envelope encryption |
| 73 | Encryption in transit | In place | HTTPS-only routes; HSTS as above; R2 presigned URLs short-lived (`lib/r2UrlPolicy.ts`) | — |
| 74 | WAF | Gap | — | No Vercel Firewall/WAF rules; CSP, HSTS and the CORS allowlist (`lib/securityHeaders.ts`, `lib/cors.ts`) are the edge controls, and the audit documents only those |
| 75 | DDoS protection | Partial | Vercel edge + per-address/token limits | No dedicated scrubbing tier |
| 76 | CORS | In place | `lib/cors.ts` allowlist, `CORS_ORIGIN_NOT_ALLOWED` | — |
| 77 | CSRF | In place | Same-origin `Origin` enforcement in `lib/cors.ts`; `credentials: "same-origin"`; the MFA session cookie is `HttpOnly` + `SameSite=Strict` + `Secure` (`lib/mfaSession.ts`) | No token-based scheme needed |
| 78 | SQL injection | N/A | No SQL; Firestore typed reads | — |
| 79 | XSS | In place | Static CSP injection (`scripts/inject-static-csp.mjs`), React escaping, React-PDF from server data | `unsafe-inline` accepted and documented |
| 80 | SSRF | In place | `assertOutboundUrl` runs inside `fetchWithTimeout` (`lib/http.ts`) — PayPal, WhatsApp, reCAPTCHA, the HIBP prefix lookup, breach notification, the password-change call and the India Post carrier feed (Basic credentials) all use it | `fetchTrustedWebhook` is the one documented exemption: operator alert webhooks (`appCheckMetrics`, `errorTracking`, `outboundMetrics`, store-outage alerts), whose URLs are deployment configuration, never request input. Browser `fetch` calls (`apiClient`, `mfaApi`, `emailVerification`, `clientErrorReporter`) are same-origin relative paths, not outbound |
| 81 | Database migrations | In place | `scripts/migrations/*` + runner, dry-run, CI dry-run job | Migration 008 still pending apply |
| 82 | Schema versioning | In place | `docs/OPERATIONS.md` §1, numbered migrations, additive-then-delete rule; `REFUND_SCHEMA_VERSION` versions the refund payload | Firestore documents themselves carry no schema version field |
| 83 | Disaster recovery | In place | `docs/runbooks/backups.md`, RPO/RTO table in §2 | Spark: no PITR until Blaze |
| 84 | Backups | In place | Nightly R2 snapshot, 30 days, heartbeat, restore drill | Drill last run 2026-11-28 |
| 85 | Failover | N/A | Platform | — |
| 86 | Multi-region deployment | Partial | Single Vercel region; Firestore replication is a project setting | Owner decision if latency demands it |
| 87 | Chaos engineering | Gap | — | No fault injection; provider outages tested by hand |
| 88 | Cost optimization | Partial | Bundle budgets, Spark-plan reasoning in §2, dependency gate | No spend alerts or review cadence |
| 89 | Cold starts | Partial | Small traced bundles, `standalone` output for self-host | Not measured |
| 90 | Serverless limits | In place | `maxDuration` per route; wall-clock budgets in sweeps; bounded bodies | — |
| 91 | Latency | In place | `docs/PERFORMANCE.md` Lighthouse results, perf budget workflow | Front-end only, no API SLO |
| 92 | Throughput | Partial | `docs/LOAD-TESTING.md` records per-endpoint RPS from `scripts/load/load.mjs` and `scripts/load/k6.js` | Re-measured by hand, not per release or in production |
| 93 | P99 latency | Partial | `scripts/load/load.mjs` computes p50/p95/p99 and `docs/LOAD-TESTING.md` sets budgets; Sentry traces give production latency for sampled requests | No production percentile metric or alert; p99 exists only in the load harness |
| 94 | Tail latency | Partial | Timeouts bound the worst case | Not measured |
| 95 | Network partitions | Partial | Deliberate fail-open (limiter) vs fail-closed (MFA denylist) documented in §5–6 | No partition test |
| 96 | Clock skew | In place | TOTP ±1 step (90 s); cron HMAC rejects a timestamp older than `CRON_REPLAY_WINDOW_MS` or ahead by more than `CRON_CLOCK_SKEW_MS` (`lib/cronAuth.ts`) | — |
| 97 | DNS | In place | Vercel domains; `docs/OPERATIONS.md` §4a covers a move | — |
| 98 | TCP vs UDP | N/A | HTTP only | — |
| 99 | HTTP/2 & HTTP/3 | N/A | Vercel edge negotiates | — |
| 100 | gRPC | N/A | Firestore Admin SDK internally | No public gRPC API |
| 101 | Webhooks | In place | `app/api/webhook/route.ts`: signature verification, event claim, idempotent replay, `MISSING_EVENT_ID` alert | — |
| 102 | API versioning | N/A | Internal same-origin API, no external consumers; the refund payload carries `schemaVersion` (`REFUND_SCHEMA_VERSION`) | No URL-versioned surface exists to version |
| 103 | Semantic versioning | Partial | `CHANGELOG.md`, Conventional Commits | App is not semver-released |
| 104 | Infrastructure as Code | Gap | Vercel/Firebase/Upstash configured in consoles | Documented by hand in `DEPLOYMENT.md` |
| 105 | Terraform | N/A | — | Same gap as 104 |
| 106 | Helm charts | N/A | — | — |
| 107 | Build caching | In place | Turborepo + npm cache in CI | — |
| 108 | Dependency hell | In place | Pinned versions, `overrides`, `dependency-gate.yml`, `check:licenses` | — |
| 109 | Production incidents | In place | `docs/runbooks/incident.md` | Log lives in `OPERATIONS.md` as prose |
| 110 | On-call | Partial | `docs/OPERATIONS.md` §6 quick reference | Single operator; no rotation or paging tool |
| 111 | Postmortems | In place | `docs/runbooks/postmortem.md` template (blameless, action items with owners, regression-test closure) + incident-log requirement | The first real postmortem should be linked from the template |

## Where the real gaps are

Not every **Gap** deserves work. Every remaining Gap — and every partial whose
missing half is not a coding task — now carries an owner decision in
`docs/DECISIONS-OPEN.md` with cost, risk and a recommendation. The ones with a
plausible failure mode for this product, in order:

1. **WAF (74)** — an hour in the Vercel console; the register recommends doing it.
2. **Production p99 (93)** — fold into the next error-watch cron change.
3. **Chaos (87)** — one fault-injection scenario per load-test run.
4. **IaC (104)** — start with the next new environment piece done as code.
5. **Pub/Sub (16) / SSE (24) / canary (53)** — correctly not built yet: no
   fan-out, no realtime UI, one operator.

## What this audit did not do

No behaviour was changed to make a row read better. Claims link to a file or a
documented procedure; where the evidence is "the platform does it", the row says
N/A rather than claiming credit. Rows marked Partial are the honest middle, and
the gap column says what is missing.
