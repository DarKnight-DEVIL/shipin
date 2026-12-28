# Engineering checklist — coverage matrix

A one-page-per-per-area answer to "do we handle X?" for the ShipIN stack: Next.js 16 on Cloudflare Workers, Firebase Auth + Firestore, PayPal, R2, Upstash Redis.

**How to read this.** `Yes` means the control exists and was found in this pass, with a pointer to where. `Partial` means it exists but is narrower than the item implies. `No` means it is absent — it is a gap, not a judgement. `N/A` means the stack does not have that problem, and the reason is given so a reader can disagree with the classification rather than wonder about it.

**Last re-verified:** 2026-12-18 for the Workers CPU limit (raised to 1000 ms); 2026-12-15 at commit `5eee3c81` for the full matrix; the rows for history, log retention and static analysis were re-checked at `4fcebbff`, when `systemHealthHistory` and the CodeQL scan landed. All 298 distinct items in the source list map to a row here; the two duplicated blocks (PITR through Video Streaming) are covered once each, noted at the end.

**How this was produced.** Not a line-by-line audit. Each row was checked against the docs in `docs/`, the workflows in `.github/workflows/`, and a targeted search of `apps/web/src` for the mechanism (`grep` counts per keyword), plus the deploy and CI output already reviewed this week. Where a row says `Yes` it has a file or doc behind it; rows marked `Untested` are honest limits — the control exists but nothing proves it works end to end.

**The stack decides a third of this list.** There is no SQL database, no container runtime, no Kubernetes, no VPC, no message broker and no GraphQL here. Those rows are `N/A` with the reason, not silently dropped.

---

## 1. Edge and delivery

| Item | Status | Evidence / note |
| --- | --- | --- |
| Load Balancing | N/A | Cloudflare's edge distributes requests; no origin pool to balance. `wrangler.jsonc` defines one Worker |
| Reverse Proxies | Yes | Cloudflare sits in front; `src/proxy.ts` handles request-level rewriting (Firebase `/__/auth` same-origin proxy in `next.config.ts`) |
| API Gateways | Partial | No gateway product. The `src/proxy.ts` matcher applies rate limits and security headers to every non-asset path, which is the gateway's job here |
| CDNs | Yes | Static assets served by Cloudflare's edge (`assets` binding in `wrangler.jsonc`); immutable `/_next/static` |
| Edge Computing | Yes | The whole app runs at the edge on Workers |
| Serverless Functions | Yes | Workers, not servers. No process to keep warm |
| Cold Starts | Partial | Workers have no traditional cold start, but the first request after a deploy pays module-init cost. `sentry.booted` in `/api/health` exposes init state |
| Stateless Services | Yes | No in-process session state; the page session is a signed cookie (`src/lib/pageSession.ts`) and shared state lives in Redis/Firestore |
| Compression (Gzip/Brotli) | Yes | Cloudflare compresses responses at the edge; the deploy also ships a gzip response feeder for Firestore's streamed payloads |
| HTTP Caching Headers | Yes | `src/lib/securityHeaders.ts`, `public/_headers`, and per-route `revalidate` |
| TTLs | Yes | App Check tokens 1 h; Redis keys carry TTLs (`src/lib/rateLimiter*`); R2 incremental cache entries carry revalidation |
| DNS | Partial | `workers.dev` subdomain today. No domain owned yet — cutover list in `DEPLOYMENT.md` |
| HTTPS / TLS | Yes | Cloudflare terminates TLS; HSTS is set in `SECURITY_HEADERS`. No certificate to rotate while on `workers.dev` |
| SSL Certificate Renewal | N/A | Certificates are Cloudflare-managed on `workers.dev`; the row becomes real at the domain cutover |
| Domain Names | No | Owner action pending. Everything currently keys off `SITE_URL_FALLBACK` in `packages/config/src/site.ts` |
| WAF (Web Application Firewall) | Partial | Cloudflare's managed WAF is available but no custom rules are declared in the repo. Application-level filtering is `src/proxy.ts` + App Check |
| DDoS Protection | Yes | Platform-level, Cloudflare by default; nothing to configure in-repo |
| Firewalls | N/A | No servers or private network to firewall |
| VPCs | N/A | No VPC; Workers reach services over HTTPS with credentials |
| SSH Keys | N/A | No hosts to SSH into. Deploys are token-authenticated (`cloudflare-deploy.yml`) |
| Regions and Availability Zones | N/A | Cloudflare's anycast network; no region choice to make. Firestore multi-region is a project setting, not app config |
| Vendor Lock-In | Partial | Real and documented: the Worker bundle is produced by `@opennextjs/cloudflare` and the cache is R2-specific. `docs/CLOUDFLARE-MIGRATION.md` records what a move back would take |
| Containers vs VMs | N/A | No containers or VMs in production |
| Docker | Partial | No Dockerfile for the app in production. The standalone build path exists for self-hosting (`standalone-output-excludes.mjs`) but is not used to deploy |
| Docker Compose | N/A | Not used |
| Kubernetes | N/A | Not used |
| Autoscaling | N/A | Workers scale per request; there is no replica count |
| Horizontal vs Vertical Scaling | N/A | Same reason. The only capacity numbers that bind are Cloudflare's cron-trigger and CPU limits, noted in `docs/CLOUDFLARE-MIGRATION.md` (the 10 ms CPU cap was raised to 1000 ms for this account on 2026-12-18 — see `docs/postmortems/2026-12-15-worker-cpu-ceiling.md`) |
| Health Checks | Yes | `/api/health` reports release, Redis, App Check, cron freshness and error counts; the deploy gate reads it (`cloudflare-deploy.yml`) |
| Graceful Shutdown | N/A | No long-lived process. The `scheduled` handler in `worker.ts` runs its routes to completion within the invocation |
| Connection Pooling | N/A | No database connections to pool; Firestore is HTTP/gRPC per request |

## 2. Configuration, secrets and supply chain

| Item | Status | Evidence / note |
| --- | --- | --- |
| Environment Variables | Yes | Typed contract in `src/config/env/` (`serverEnvKeys.ts`, `production.ts`); `next.config` inlines `NEXT_PUBLIC_*` at build |
| Secrets Management | Yes | 44 Worker secrets via `wrangler secret put`; CI secrets for deploy; `.dev.vars` is local-only and gitignored |
| Secret Rotation | Partial | `credential-rotation-check.yml` runs on a schedule and flags age; rotation itself is manual and documented per credential in `docs/OPERATIONS.md` |
| Principle of Least Privilege | Partial | Firebase service account is broad (legacy editor-ish); `docs/runbooks/least-privilege-service-account.md` records the target state and what blocks it. R2 tokens are per-bucket in intent, not yet verified per-token |
| API Keys | Yes | PayPal client id/secret, App Check site key, Sentry DSN; none in the client bundle except the public ones intended to be |
| Lockfiles | Yes | `package-lock.json` committed; CI installs with `npm ci` |
| Dependency Pinning | Yes | Runtime deps pinned exactly; GitHub Actions pinned by SHA with version comments |
| Supply Chain Attacks | Partial | Pinned SHAs and a lockfile close the common paths. `npm audit`-style scanning runs in `dependency-gate.yml`; no SBOM or provenance verification |
| Dependency Vulnerabilities | Yes | `dependency-gate.yml` (scheduled) + Dependabot; 15 PRs triaged this week |
| License Compliance | Yes | `npm run check:licenses` (`scripts/check-licenses.mjs`) fails the build on a disallowed license |
| Infrastructure as Code | Partial | `wrangler.jsonc`, workflows and the Firebase rules/index files are declarative and reviewed. There is no Terraform/Pulumi; the Cloudflare account itself is hand-managed |
| Configuration Management | Partial | Same files as above; drift is caught by `check:*` scripts rather than by a state file |

## 3. Authentication

| Item | Status | Evidence / note |
| --- | --- | --- |
| Authentication | Yes | Firebase Auth (email/password + Google); server verifies ID tokens in `src/lib/auth.ts` |
| Password Hashing | N/A | Firebase Auth hashes (scrypt); the app never sees a password |
| Salting | N/A | Same reason — no password material in this codebase |
| Session Management | Yes | Signed page-session cookie (`src/lib/pageSession.ts`) with `httpOnly`, `secure`, `sameSite: strict`, plus Firebase ID tokens for API calls |
| Cookie Flags (HttpOnly, Secure, SameSite) | Yes | Verified in `pageSession.ts:170-172`; asserted in `src/lib/*session*` tests |
| JWTs | Yes | Firebase ID tokens verified server-side (audience and issuer checked; the "incorrect aud" failure mode is covered in tests) |
| Token Expiration and Refresh | Yes | Provider-managed (1 h ID tokens); App Check tokens 1 h; MFA session has its own TTL |
| OAuth | Yes | Google sign-in via Firebase's OAuth flow, proxied same-origin through `/__/auth` |
| Two-Factor Authentication | Yes | TOTP MFA (`src/lib/mfa.ts`, `mfaProof.ts`, `mfaBackupCodes.ts`) with a session route and a fail-closed denylist (`mfaDenylist.ts`) |
| Magic Links | No | Not offered. Email-link sign-in is not a Firebase feature this app enables |
| Passkeys | No | Deliberately not offered — recorded in `docs/OPERATIONS.md` §4a (a domain move would invalidate them) |
| Single Sign-On (SSO) | No | No enterprise SSO/SAML. Google sign-in is the only federated option |
| Password Reset Flows | Yes | Firebase-hosted reset flow; the app sends the email and handles the action link (`src/lib/emailTemplates.ts`) |
| Email Verification | Yes | `emailVerification.ts` + `emailVerificationTokens.ts`; tokens are single-use and expiry-checked |
| Brute Force Protection | Yes | `src/lib/loginRisk.ts` + `loginRiskCaptcha.ts` (risk scoring, reCAPTCHA escalation), plus per-IP rate limits in `src/proxy.ts` |
| Account Lockout | Partial | Escalating challenge and rate limits rather than a hard lockout counter; no admin-set lock exists |
| Bot Protection | Yes | Firebase App Check with reCAPTCHA Enterprise, enforced (`APP_CHECK_ENFORCEMENT=true`, verified live) |
| CAPTCHA | Yes | reCAPTCHA Enterprise as the App Check provider, plus a challenge path on risky logins |

## 4. Authorization

| Item | Status | Evidence / note |
| --- | --- | --- |
| Authorization | Yes | Every API route authorizes server-side: `src/lib/auth.ts` for users, `src/lib/adminAuth.ts` for the admin surface |
| Role-Based Access Control | Yes | Role/permission model in `src/config/permissions.ts` with `permissions.test.ts`; role claims checked per route |
| Row-Level Security | Partial | Firestore has no RLS. Equivalent controls: security rules (`firestore.rules` + `tests/rules/*`) and tenant scoping inside transactions |
| IDOR (Insecure Direct Object References) | Yes | Ownership is asserted per document read/write, not inferred from the URL; regression tests in `tests/rules/` and route tests |
| Mass Assignment | Partial | Request bodies are parsed field-by-field with zod schemas rather than spread into documents; no generic `update(data)` path found |
| Multi-Tenancy | N/A | Single-tenant product: one operator, many customers, all in one Firestore database |
| Admin Panels | Yes | `/admin/*`, guarded by `adminAuth.ts` and a page-session cookie; `adminAudit.ts` records actions |
| API Keys (as a user auth method) | No | Customers authenticate with Firebase ID tokens; no long-lived API keys are issued |
| Audit Logs | Yes | `src/lib/adminAudit.ts` writes admin actions; retention covered by the purge route |

## 5. Input, output and browser security

| Item | Status | Evidence / note |
| --- | --- | --- |
| Input Validation | Yes | zod schemas per route (`src/lib/validation.ts` and 16 files using zod); parsing happens before any write |
| Data Validation on the Server | Yes | Validation is server-side by construction — API routes parse, the client only mirrors it. `check:client-admin-boundary` also fails the build if admin logic reaches client bundles |
| Zod / JSON Schema | Yes | zod for runtime schemas. JSON Schema only inside `firestore.indexes.json`; no published request schemas |
| SQL vs NoSQL | N/A | The choice is already made: Firestore (NoSQL), documented in `docs/ARCHITECTURE.md`. The cost is no joins and no constraints, both listed below |
| SQL Injection | N/A | No SQL database and no raw query strings anywhere. Firestore access goes through the SDK with structured paths |
| Raw SQL | N/A | Same reason |
| XSS (Cross-Site Scripting) | Yes | React escaping, plus one `dangerouslySetInnerHTML` for JSON-LD that goes through `serializeJsonLd` (script-context escaped). CSP is the second layer |
| CSRF | Yes | Session cookie is `sameSite: strict`; API auth uses a bearer ID token, not an ambient cookie. Verified in `pageSession.ts` and `securityHeaders.ts` |
| Clickjacking | Yes | `X-Frame-Options` and `frame-ancestors` in `SECURITY_HEADERS`, with a documented exemption for the Firebase auth helper |
| Content Security Policy | Yes | Nonce-based policy for on-demand routes, hash-based for prerendered ones, generated hashes in `dynamicRoutes.generated.ts`; verified against 84 prerendered pages by `check:static-csp` |
| Security Headers | Yes | `src/lib/securityHeaders.ts` is the single source; `public/_headers` must stay byte-identical (enforced by `injectStaticCsp.test.ts`) |
| CORS | Yes | `src/lib/cors.ts` allows an explicit origin list (`APP_ALLOWED_ORIGINS`), echoes back only a matching origin, and omits the header otherwise — not a wildcard |
| SSRF (Server-Side Request Forgery) | Partial | Outbound calls are to fixed hosts (PayPal, Firebase, R2, Resend) through `src/lib/http.ts`. There is no generic user-supplied URL fetch. No explicit host allowlist object — the guarantee is structural, not asserted by a check |
| Open Redirects | Yes | The `?next=` target must start with `/` and not `//` (`LoginClient.tsx:126`, `validation.ts:148`) |
| Path Traversal | N/A | No filesystem access in the Worker. R2 keys are built from server-generated ids, not user paths |
| Command Injection | N/A | No `child_process` in application code (the only occurrences are in tests) |
| File Upload Security | Yes | `api/r2/upload/route.ts`: content-type allowlist (JPG/PNG/WebP) plus magic-byte sniffing, not the declared type alone; uploads land in a bucket that is never public, reads go through presigned URLs |
| Mass Assignment | Partial | Field-by-field zod parsing; no spread-into-document helper was found |
| IDOR | Yes | Ownership asserted per document access, with rules tests in `apps/web/tests/rules/` |
| PII in Logs | Partial | `src/lib/logger.ts` redacts known fields and `auth.redact.test.ts` pins it; redaction is a denylist, so a new sensitive field needs adding there |
| Encryption in Transit | Yes | TLS everywhere; HSTS set; internal calls are HTTPS |
| Encryption at Rest | Partial | Platform-provided (Firestore, R2, Cloudflare). No application-level field encryption — inspection photos and addresses are stored as-is |
| Hashing vs Encryption | Yes | Where hashing is needed it is hashing (`mfaBackupCodes.ts`, MFA secrets), never reversible storage of a factor |
| Secret Rotation | Partial | See §2 |

## 6. Data layer

| Item | Status | Evidence / note |
| --- | --- | --- |
| Database Transactions | Yes | `runTransaction` in 24 modules; money paths write inside a transaction, and `wallet-invariants` cron re-checks balances |
| Race Conditions | Yes | Transactional read-modify-write plus `paypal-reconcile` / `wallet-invariants` sweeps that repair what a lost race would leave behind |
| Idempotency | Yes | `src/lib/idempotency.ts` + `idempotencyKey.ts`; webhook processing keyed by provider id so a redelivery cannot double-credit |
| Database Indexing | Yes | `firestore.indexes.json` with `check:firestore-indexes` in CI; composite indexes added alongside any new multi-field query |
| Query Plans (EXPLAIN) | N/A | Firestore has no query planner to inspect; the analogue is index coverage, checked above and documented in `docs/FIRESTORE_LIST_READS.md` |
| Read Replicas | N/A | Firestore exposes no replica to route reads to; read scaling is index and pagination discipline instead |
| N+1 Queries | Partial | Not a classic N+1 risk (no joins), but unbounded fan-out on list reads is real — measured and capped, see `docs/FIRESTORE_LIST_READS.md` and `check:firestore-list-caps` |
| Pagination | Yes | `src/lib/adminPagination.ts`, cursor pagination on list routes, and a CI cap on how many documents a list may read |
| Database Migrations | Yes | `scripts/migrations/` with a runner, dry-run job in CI (`Migration Dry-Run`) |
| Zero-Downtime Migrations | Yes | Additive-only steps documented in `docs/OPERATIONS.md` §1; no destructive change ships in the same commit as the code that needs it |
| Data Migration Scripts | Yes | Same directory; `migration-runner.test.ts` covers ordering and idempotence |
| Schema Design | Yes | Documented data model with versioning in `docs/OPERATIONS.md` §1 |
| Database Normalization | N/A | Document store; denormalised by design where reads demand it |
| Denormalization | Yes | Deliberate, and recorded where it exists — the money-path invariant tests exist because denormalised counters can drift |
| Primary Keys | Yes | Firestore document ids; ids are generated server-side, not user-supplied |
| UUIDs vs Auto-Increment IDs | Partial | Server-generated ids; no UUID library, so ids are Firestore's own. No sequential ids are exposed |
| Unique Constraints | Partial | No unique constraint primitive. Uniqueness is enforced inside transactions (e.g. one payment order per request) and by rules |
| Foreign Keys | N/A | No FK constraints; referential integrity is code-enforced and checked by invariant crons |
| Database Constraints | Partial | Security rules reject shapes, but there is no DB-level constraint. Money invariants are the compensating control |
| Joins | N/A | Document store |
| ORMs | N/A | Firestore SDK; `firebaseDb.ts` wraps it |
| Database Locks | N/A | Firestore transactions instead |
| Deadlocks | N/A | Same reason; transactions retry on contention |
| Isolation Levels | N/A | Firestore transactions are serializable over the documents they touch; there is no level to configure |
| ACID | Partial | Atomic within a transaction's document set; cross-collection invariants are eventual and repaired by cron |
| Eventual Consistency | Yes | Assumed and designed for: cache is R2 + revalidation, counters are reconciled by sweeps |
| Soft Deletes | No | Deletion is real, followed by retention purge. There is no `deletedAt` tombstone, so "undelete" is only possible from a backup |
| Seed Data | Yes | `scripts/e2e/seed-*.mjs` for fixtures; migrations seed reference data |
| Full-Text Search | No | Not implemented — no search index. Filtering is by equality/range queries |
| Point-in-Time Recovery | Yes | Firestore 7-day PITR window, documented in `docs/OPERATIONS.md` §2 |
| Backups | Yes | `firestore-backup.yml` (scheduled export) + policy and restore procedure in `docs/runbooks/backups.md` |
| Testing Backup Restores | Yes | `restore-drill.yml` restores into an emulator and fails if the restore is not byte-complete |
| Data Retention Policies | Yes | `src/lib/compliance/dpdp.ts` defines retention; `retention-purge` route + cron enforce it |
| Key-Value Stores | Yes | Upstash Redis for rate limits, flags, counters |
| Redis | Yes | Same; `src/lib/runtime.ts` degrades to in-memory when absent, and `/api/health` reports `redis: connected` |
| Object Storage | Yes | Cloudflare R2; separate buckets for customer files and the Next incremental cache |
| Presigned URLs | Yes | `api/r2/upload-url` and `api/r2/view`; short-lived, scoped per object |
| Image Optimization | Yes | `next/image` plus the `sharp`-free Workers path, and the format allowlist at upload |
| Video Streaming | Yes | Presigned R2 playback; `media-src` was widened for exactly this (commit `55b68c54`) |

## 7. Performance and caching

| Item | Status | Evidence / note |
| --- | --- | --- |
| Caching | Yes | R2-backed incremental cache (`open-next.config.ts`); prerendered pages served from it |
| Cache Invalidation | Partial | Route-level `revalidate` and R2 entry TTLs. No targeted purge API — a stale entry ages out rather than being evicted |
| HTTP Caching Headers | Yes | `public/_headers` plus per-route headers from `securityHeaders.ts` |
| TTLs | Yes | Redis keys, App Check tokens and presigned URLs all carry explicit TTLs |
| Bundle Size | Yes | `check:bundle-budget` with per-route KB budgets, re-baselined at measured + 3 KB |
| Performance Budgets | Yes | Same check in CI, plus `perf-budget.yml` Lighthouse on a schedule |
| Code Splitting | Yes | Route-level splitting by Next, plus explicit `dynamic()` imports for heavy widgets |
| Lazy Loading | Yes | `next/dynamic`, deferred media, `loading.tsx` boundaries |
| Core Web Vitals | Yes | LCP / CLS / TBT asserted in `.lighthouserc.json` (warning level) |
| Server-Side Rendering | Yes | App Router; most pages prerendered, on-demand routes SSR |
| Static Site Generation | Yes | 84 prerendered pages, enumerated in `dynamicRoutes.generated.ts` |
| Load Testing | Partial | Approach documented in `docs/LOAD-TESTING.md`; no scheduled load test and no committed results |
| Profiling | Partial | Bundle analyzer (`ANALYZE=true`) and Sentry spans. No CPU profiling in production |
| Debugging | Yes | `/api/health`, Sentry, correlation ids, and the quick reference in `docs/OPERATIONS.md` §6. Limit: stack traces in Workers Logs are minified since `upload_source_maps: false` in `wrangler.jsonc` (Cloudflare's 60 MiB sourcemap ceiling failed a deploy); Sentry keeps full maps, so errors are debugged there |
| Time Zones | Yes | Stored as UTC; display formatting uses `Intl` with an explicit zone where it matters |
| Character Encoding | Yes | UTF-8 throughout; `check:workflows` even asserts the workflow files decode as UTF-8 |

## 8. Reliability and failure handling

| Item | Status | Evidence / note |
| --- | --- | --- |
| Timeouts | Yes | `src/lib/http.ts` sets per-call timeouts; the AOT warmup also races each probe so a dead port cannot hang a build |
| Retries | Yes | `src/lib/http.ts` retry policy with tests (`http.retry.test.ts`); PayPal capture and settle paths retry deliberately, not blindly |
| Exponential Backoff | Yes | In the same retry helper; the notification outbox backs off per attempt |
| Idempotency | Yes | `idempotency.ts` + provider-id keyed webhook processing |
| Circuit Breakers | Partial | Implemented in `src/lib/circuitBreaker.ts` and used by `notificationService.ts` only. Not a general-purpose control |
| Rate Limiting | Yes | Per-IP and per-user limits in `src/proxy.ts` and route-level limiters; Upstash-backed in production, with an in-memory fallback |
| Throttling | Partial | Present for outbound email and notifications; not applied to every external call |
| Backpressure | Partial | Notification outbox depth is visible and dead-letters instead of growing without bound; there is no queue-depth based shedding |
| Graceful Degradation | Yes | Redis outage degrades features rather than failing requests (feature flags fail open, MFA denylist fails closed); tracking serves a placeholder feed |
| Fallbacks | Yes | Same mechanisms; `/api/health` names which fallback is active |
| Monitoring | Yes | Heartbeats, error counters, App Check rejections and outbound metrics, all surfaced on `/api/health` and watched by cron (`docs/monitoring.md`) |
| Health Checks | Yes | `/api/health` is the single source, and the deploy gate refuses to go green without it |
| Dead Letter Queues | Yes | `notificationOutboxDead` collection plus an admin resend route; alert raised once per stuck message |
| Message Queues | Partial | No broker. A Firestore-backed outbox stands in for one, with a cron drain and a dead-letter path |
| At-Least-Once Delivery | Yes | Outbox semantics: write before delete, so a crash duplicates rather than loses |
| Distributed Locks | Partial | Transactional guards rather than a lock service; sufficient for the counter and payment paths |
| Event-Driven Architecture | Partial | Cron-driven sweeps and webhooks, not an event bus |
| Pub/Sub | N/A | No broker |
| Batch Processing | Yes | Cron sweeps process in bounded batches (expire quotes, purge retention, reconcile payments) |
| Streaming Large Files | Partial | Inspection photos are size-bounded and uploaded directly to R2, not through the Worker; no chunked upload |
| Async / Await | Yes | Async throughout; the Worker handler awaits OpenNext and Sentry wrappers |
| Concurrency | Yes | Invariant crons exist because concurrent money writes are the hard case (`wallet-invariants`, `paypal-reconcile`) |
| Memory Leaks | Partial | Workers recycle isolates, so a leak is bounded; no heap profiling. Caches are bounded by TTL |
| One-Off Scripts vs Services | N/A | No long-running daemons |

## 9. Delivery and release

| Item | Status | Evidence / note |
| --- | --- | --- |
| Git | Yes | Single `main`, linear history, conventional commit subjects |
| Branching Strategies | Partial | Trunk-based on `main`; no long-lived release branches. Documented in `CLAUDE.md` |
| Pull Requests | Yes | Dependabot uses them; human work has gone straight to `main` this week with the pre-commit gates as the control |
| Code Review | Partial | Reviews happen, but nothing enforces one approval before merge to `main` |
| Merge Conflicts | N/A | No parallel branches to conflict |
| Rebasing | N/A | Same |
| Git Tags and Releases | No | No tags; the release identity is the commit SHA (that is what Sentry and `/api/health` report) |
| Changelogs | No | Commit log only |
| Semantic Versioning | Partial | `package.json` carries a version; nothing is published, so it is informational |
| CI/CD | Yes | `ci.yml` (7 jobs) and `cloudflare-deploy.yml` (build → deploy → health gate) |
| Rollbacks | Yes | `wrangler rollback` documented; Cloudflare keeps the previous version, and the deploy gate names the command |
| Blue-Green Deployments | Partial | Workers deploys are versioned and atomic, so the old version keeps serving until the new one is live — effectively blue-green without traffic split |
| Canary Releases | No | No traffic percentage split. Deploy, then read `/api/health` |
| Rolling Deployments | Partial | Platform behaviour, not a strategy chosen here |
| Staging Environments | No | Retired this week: it had gone stale, and with no customers it protected nothing. How to stand one up again is in `DEPLOYMENT.md` |
| Environment Parity | Partial | One environment, so nothing to drift. The loss is that config changes reach users directly |
| Feature Flags | Yes | `src/lib/featureFlags.ts` + admin toggle route; flags fail open on Redis outage |
| Infrastructure as Code | Partial | See §2 |
| Configuration Management | Partial | See §2 |
| Pre-Commit Hooks | Yes | `.githooks/pre-commit`: typecheck, lint, formatting, secret tripwire |
| Code Linting | Yes | ESLint 10 with `eslint-config-next`, `--max-warnings 0` in CI |
| Code Formatting | Yes | Prettier with a repo-wide `--check` in CI |
| Static Typing | Yes | TypeScript strict; `tsc --noEmit` in CI |
| Type Safety | Partial | Strict TS at the edges, but Firestore documents are typed by convention and validated at runtime with zod rather than at the type level |
| Secret Scanning | Yes | TruffleHog in CI plus the pre-commit tripwire |
| Security Scanning (SAST / DAST) | Partial | CodeQL (`.github/workflows/codeql.yml`, `security-extended`, weekly + on push/PR) covers static analysis; secret scanning and license checks run separately. No DAST: nothing attacks the deployed Worker |
| Dependency Scanning | Yes | `dependency-gate.yml` + Dependabot |

## 10. Observability and operations

| Item | Status | Evidence / note |
| --- | --- | --- |
| Logging | Yes | `src/lib/logger.ts` structured JSON logs |
| Structured Logging | Yes | Same module; fields rather than interpolated strings |
| Log Levels | Yes | Leveled logger, and `LOG_LEVEL` is part of the env contract |
| Log Retention | Partial | Raw logs are short-lived by plan. The durable record is now explicit: `systemHealthHistory` holds an hourly health sample for 30 days (`lib/healthHistory.ts`, written by the `healthSnapshot` cron), so an outage leaves a trace after the log window closes. It is a sample, not full logs |
| Correlation IDs | Yes | `x-request-id` minted or forwarded in `src/proxy.ts`, returned on responses, and attached to logs |
| Distributed Tracing | Partial | Sentry traces spans across the Worker and client; no OpenTelemetry exporter and no cross-service trace to PayPal |
| Error Tracking | Yes | Sentry with source maps (`sourceMapsEnabled` verified live) + `src/lib/errorTracking.ts` counters |
| Metrics | Yes | `outboundMetrics`, `appCheckMetrics`, `adminReadMetrics`, analytics counters |
| Dashboards | Partial | `/admin/status` renders the live health payload as labelled rows, with `pending` (unconfigured) kept separate from `warn` (broken). No history or charts; Sentry covers the time dimension |
| Alerting | Yes | `error-watch-cron.yml`, `cron-watchdog.yml`, and `ALERT_WEBHOOK_URL` |
| Status Pages | Partial | Public `/status` renders the live check in customer language (website/checkout, request updates, tracking), with unbuilt features shown as "not available yet" rather than degraded, and no uptime claim. It shows the present only — no incident history, no SLO chart |
| SLOs | Yes | Defined in `docs/monitoring.md` §SLOs, with the honest note about which are automated |
| SLAs | No | No contractual SLA offered to customers |
| Incident Response | Yes | `docs/runbooks/incident.md` |
| Postmortems | Yes | `docs/runbooks/postmortem.md` with a template |
| On-Call | Partial | Single operator; `docs/OPERATIONS.md` §6 is the quick reference, and the cron watchdog is the pager |
| Runbooks | Yes | `docs/runbooks/`: deploy, backups, incident, postmortem, email deliverability, least-privilege, oracle migration |
| Cron Monitoring | Yes | Heartbeats per job; `crons.degraded` in `/api/health`; the watchdog re-dispatches **and** reports staleness |
| Observability | Partial | Logs, metrics, traces and errors exist; they are not assembled into one place with retention |

## 11. Testing

| Item | Status | Evidence / note |
| --- | --- | --- |
| Automated Testing | Yes | 375 Vitest files plus Playwright suites and Firestore rules tests |
| Unit vs Integration vs End-to-End | Yes | Unit (Vitest), integration (route tests against a Firestore emulator via `vitest.rules.config.ts`), E2E (Playwright in `playwright-test/tests`) |
| Code Coverage | Yes | `npm run test:coverage` with floors in `coverage-thresholds.mjs`, plus `check:coverage-globs` and `check:compliance-tests` to stop silent exclusions |
| Coverage Gates | Yes | Money-path, rules and compliance modules must have tests — `check:money-globs` fails the build otherwise |
| Mocking | Yes | `vi.mock` with hoisted mocks per suite; emulator instead of mocks where behaviour matters |
| Test Fixtures | Yes | `apps/web/tests/`, `__fixtures__/`, and seed scripts under `scripts/e2e/` |
| Flaky Tests | Partial | One known intermittent — `dead-letters/route.test.ts` — passes every time it runs alone and only ever failed inside a full run on a machine that was also building. Mitigated by raising `testTimeout` to 20 s (see `vitest.config.ts`), the same load-contention reasoning behind the existing 20 s `hookTimeout`. Root cause inferred, not proven |
| Regression Testing | Yes | The AOT/codegen bug, the CSP media regression and the streaming termination each have a dedicated test |
| Test-Driven Development | No | Not the working style here; tests are written with or after the change |
| Smoke Tests | Yes | `cloudflare-smoke.yml` exercises the deployed Worker; `test:contract` covers the admin API shape |
| Load Testing | Partial | See §7 |
| Security Scanning (SAST / DAST) | Partial | See §9 |
| Penetration Testing | No | No third-party pen test yet. The internal audit lives in `SECURITY_AUDIT.md` |
| OWASP Top 10 | Partial | Addressed item by item across §4–§5, with no OWASP checklist artefact tying them together |
| Reviewing AI-Generated Code | Partial | Practice documented in `CLAUDE.md`; no mechanical gate |

## 12. API design

| Item | Status | Evidence / note |
| --- | --- | --- |
| REST | Yes | Route handlers under `src/app/api/**`, resource-shaped paths |
| GraphQL | N/A | Not used |
| WebSockets | N/A | Not used — no realtime channel |
| Server-Sent Events | N/A | Not used |
| HTTP Methods | Yes | Verb per intent (`GET`/`POST`/`DELETE`); state changes are never `GET` |
| HTTP Headers | Yes | Security and rate-limit headers set centrally in `src/proxy.ts` |
| HTTP Status Codes | Yes | Explicit codes with stable error bodies (`{success, error, code}`); 401 vs 403 vs 409 distinguished |
| Error Handling | Yes | Route-level try/catch that logs, tracks and returns a typed body rather than leaking a stack; `clientErrorReporter` covers the browser side |
| Request / Response Lifecycle | Yes | `src/proxy.ts` (limit, CSP, request id) → route (auth, validation, work) → handler |
| JSON Schema | Partial | zod at runtime, JSON Schema only in the Firestore index file |
| OpenAPI | No | No generated spec. `docs/API.md` describes the routes by hand |
| API Documentation | Partial | `docs/API.md` exists; no route is generated into it, so drift is possible |
| API Versioning | No | Single unversioned surface, consumed only by this app |
| Backward Compatibility | Partial | Client and server ship together, so compatibility is not an external contract |
| Breaking Changes | Partial | Nothing external to break; the internal rule is that the server is the source of truth |
| Deprecation | No | No deprecation policy or headers |
| SDKs | No | No published client SDK |
| Third-Party API Limits | Yes | PayPal rate limits and retry behaviour handled in `src/lib/paypal/*`; Upstash and Resend limits surfaced through the same helpers |
| Idempotency Keys (outbound) | Yes | Outbound money calls carry provider-side idempotency |

## 13. Money and payments

| Item | Status | Evidence / note |
| --- | --- | --- |
| Money Handling | Yes | Integer minor units only, ADR-0008; `src/lib/money.ts` with `money.test.ts` |
| Floating Point Errors | Yes | Floats are excluded by type: `Minor` is an integer count, rounding is explicit at the call site |
| Payment Processing | Yes | PayPal orders created and captured server-side (`capture-order`, `capturePayPalPayment.ts`) |
| Payment Webhooks | Yes | `/api/webhook` verifies the PayPal signature before use, then settles idempotently |
| Refunds and Chargebacks | Partial | Refunds implemented end to end, including partial refunds with both-portions tests. Chargeback handling exists only as a webhook path; there is no dispute workflow |
| Subscriptions and Billing | N/A | No recurring billing; customers fund a wallet |
| PCI Compliance | Yes | Card data never touches this system — PayPal-hosted approval, so the app stays out of cardholder scope |
| Sales Tax / VAT | No | Not implemented. Duty figures on the marketing pages are informational, not a tax engine |
| Currency Handling | Partial | Minor-unit exponent table supports multiple currencies; the product currently prices in one |
| Wallet Invariants | Yes | `wallet-invariants-cron.yml` re-derives balances and alerts on drift |
| Payment Reconciliation | Yes | `paypal-reconcile-cron.yml` sweeps captured-but-unsettled payments |
| Money-Path Change Control | Yes | `check:money-globs` requires tests for money modules; invariant rules tests live in `apps/web/tests/rules/` |

## 14. Privacy and compliance

| Item | Status | Evidence / note |
| --- | --- | --- |
| Data Privacy (GDPR) | Partial | GDPR-shaped controls (export, deletion, retention, consent record, DPA notes in `docs/DPAS.md`) on an India-first product governed primarily by DPDP. See `src/lib/compliance/dpdp.ts` |
| Data Export and Deletion Requests | Yes | Self-serve export at `api/user/export`; deletion both self-serve and via `api/admin/users/[uid]/delete`, with the retention purge behind it |
| Cookie Consent | Partial | Only essential cookies are set, so no banner is shown — a defensible position recorded in the cookie policy. There is a consent record module (`src/lib/compliance/consent.ts`) for what consent does need capturing |
| Terms of Service and Privacy Policy | Yes | `/terms`, `/privacy-policy`, `/cookie-policy`, `/refund-policy`, `/acceptable-use`, `/disclaimer`, with tests asserting the required clauses |
| Data Retention Policies | Yes | `dpdp.ts` retention table enforced by the purge route and cron |
| PII in Logs | Partial | Denylist redaction in `logger.ts`; see §5 |
| Analytics | Yes | First-party counters only (`requestCounters.ts`, `analytics-counters` migration) with a drift check; no third-party analytics product — the earlier Vercel Analytics claim was withdrawn as inaccurate |
| Event Tracking | Partial | Product events are counters, not a funnel/tracking pipeline |
| Product Metrics | Partial | Counters answer "how many", not cohort or conversion questions |
| Audit Logs | Yes | `adminAudit.ts` |
| Subprocessors Disclosure | Yes | `/subprocessors` lists each processor and what it receives; kept in step with reality (Vercel removed after the migration) |
| Content Moderation | N/A | No user-generated content is published |
| Spam and Abuse Prevention | Yes | App Check, rate limits, login risk scoring, and admin-triggered account status changes |

## 15. Frontend, accessibility and internationalisation

| Item | Status | Evidence / note |
| --- | --- | --- |
| Accessibility | Yes | `accessibility.spec.ts` runs axe on the public pages with `critical` failures failing the build; `/accessibility` publishes the statement; rules in `docs/COMPLIANCE-WEB.md` |
| SEO | Yes | Metadata API with canonical URLs (`packages/config/src/site.ts`), `robots.ts`, `sitemap.ts`, and an `llms.txt` route; each has a test |
| Meta Tags and Open Graph | Yes | `openGraph`/`twitter` blocks in `layout.tsx` and per-page metadata |
| Mobile Responsiveness | Partial | Responsive layouts throughout, but no automated viewport matrix — a regression here would be caught by eye or by a user |
| Internationalization (i18n) | Partial | A typed message catalogue (`src/i18n/messages.ts`, en + hi, completeness enforced by the compiler) and a cookie-selected locale. One page is translated: `/status`. Everything else is English — `docs/I18N.md` lists it |
| Localization (l10n) | Partial | `Intl` with `en-IN` for INR and explicit zones; Devanagari webfont self-hosted with `preload: false` so English pages do not pay for it. No second currency or date convention yet |
| Loading States | Yes | `loading.tsx` boundaries and per-component skeletons |
| Empty States | Yes | Every list surface has an explicit empty state |
| Form Validation UX | Yes | Inline field errors mirroring the zod schema; drafts preserved (`formDrafts.ts`) |
| Optimistic UI Updates | Partial | Used where a failed write is harmless; money actions wait for the server |
| Client-Side State Management | Yes | Server components plus a thin client store; no global state library |
| Cross-Browser Compatibility | Partial | Modern-browser target; no device/browser matrix in CI |
| Browser DevTools | N/A | A practice, not a control |
| Push Notifications | No | No FCM/messaging integration in the app |
| Mobile App Versioning and Forced Updates | N/A | No mobile app |
| Offline Support | N/A | No service worker; the app requires connectivity |
| Deep Linking | N/A | Web app with normal URLs |

## 16. Messaging: email, SMS and notifications

| Item | Status | Evidence / note |
| --- | --- | --- |
| Transactional Email | Yes | `src/lib/mailer.ts` (Resend, with SMTP fallback) and templated bodies in `emailTemplates.ts` |
| Email Deliverability (SPF, DKIM, DMARC) | Partial | Procedure and checks documented in `docs/runbooks/email-deliverability.md`. Sending from the operator's Gmail relay today, so the records are theirs, not a domain we own |
| Notifications (in-app) | Yes | Notification outbox with a cron drain and a dead-letter view in `/admin` |
| SMS Delivery | N/A | No SMS channel. MFA is TOTP, not SMS |
| WhatsApp | Partial | Linking/contact flow only (`src/lib/whatsapp.ts`), not a delivery channel |
| Third-Party API Limits | Yes | See §12 |

## 17. Runtime and architecture shape

| Item | Status | Evidence / note |
| --- | --- | --- |
| Microservices vs Monoliths | N/A | One Worker: a modular monolith with `src/lib` boundaries |
| Service Discovery | N/A | No services to discover; every dependency is a fixed URL |
| Event Loop | Yes | Workerd's event loop. Nothing blocks it — no synchronous file or CPU-heavy work in request paths |
| Blocking vs Non-Blocking I/O | Yes | All I/O is awaited; the one place a hang was possible (gRPC to a closed port) is bounded by a race, documented in ADR 0013 |
| Debouncing | Partial | Used in search/filter inputs; not a systemic control |
| Unix Timestamps | Yes | Stored as Firestore timestamps, converted at the edges |
| ISO 8601 Dates | Yes | Serialised as ISO strings in JSON responses |
| Stateless Services | Yes | See §1 |
| Graceful Degradation | Yes | See §8 |
| A/B Testing | No | Not implemented; feature flags could carry it but no experiment framework exists |

## 18. AI and LLM surface

This product ships no LLM feature. The rows below are therefore about **how AI is used in developing it**, which is the only place they apply.

| Item | Status | Evidence / note |
| --- | --- | --- |
| Prompt Injection | N/A | No LLM in the request path |
| LLM API Costs | N/A | No LLM API is called by the app |
| Token Limits | N/A | Same |
| Embeddings | N/A | No embedding store |
| Vector Databases | N/A | None |
| RAG (Retrieval-Augmented Generation) | N/A | None |
| Streaming LLM Responses | N/A | None |
| Evaluating AI Output | Partial | Practice: AI-generated changes are verified by running the thing (build, deploy, curl, browser), not by reading the diff — the pattern used all week |
| Reviewing AI-Generated Code | Partial | Recorded in `CLAUDE.md`; the mechanical backstop is CI, and this week showed CI alone is not enough (a cached turbo pass hid a real typecheck) |
| Hallucinated Dependencies | Yes | Mitigated structurally: dependencies are pinned and `npm ci` runs against a committed lockfile, so a package that does not exist cannot install |

## 19. Cost and disaster recovery

| Item | Status | Evidence / note |
| --- | --- | --- |
| Cost Monitoring | Partial | Plan-level limits are known and documented (Workers Free: 5 cron triggers; Firestore and Upstash free tiers). No billing alert is configured |
| Disaster Recovery | Yes | `docs/runbooks/backups.md` (RPO/RTO, PITR window, restore drill) + `restore-drill.yml` proving the restore works |
| Testing Backup Restores | Yes | Same drill, scheduled |
| Vendor Lock-In | Partial | See §1 |

## 20. Craft and process

| Item | Status | Evidence / note |
| --- | --- | --- |
| READMEs | Partial | Root `README.md`, `apps/web/src/app/api/README.md`, plus `AGENTS.md`/`CLAUDE.md` for working rules. No README per module |
| Architecture Decision Records | Yes | `docs/adr/` — including 0008 (money as minor units) and 0013 (AOT codegen) |
| Separation of Concerns | Yes | Routes parse and authorize; `src/lib/*` holds behaviour; `src/features/*` holds domain UI |
| DRY vs Premature Abstraction | Partial | Judgement, not a control. The repo has both: shared helpers where duplication hurt, and deliberate repetition where a shared abstraction would have coupled unrelated routes |
| YAGNI | Partial | Same |
| Refactoring | Partial | Happens inside feature commits; no dedicated refactor budget |
| Code Comments | Yes | Comments explain *why* (the browser-partitioned Firebase helper, the Turbopack tree-shaking note). Several exist because a past incident is otherwise unexplainable |
| Technical Debt | Partial | Tracked in `docs/PLAYBOOK.md` (gaps per layer) and `docs/DECISIONS-OPEN.md`, not in an issue tracker |
| Reading Documentation | Yes | This matrix was built from the docs rather than memory; where docs and code disagreed, code won and the doc was fixed |
| Reading Error Messages | Yes | Two examples from this week: the real cause of the red cron jobs was an `npm ci` postinstall error, and the App Check 403 was `minValidScore`, not a broken key |
| Reading Stack Traces | Yes | Sentry with uploaded source maps, so traces point at source. The platform's own log traces are minified by that same choice — see the Debugging row |
| Writing Good Bug Reports | Partial | Postmortem template exists; no issue template |
| Command Line Basics | N/A | A skill, not a control |
| Package Managers | Yes | npm workspaces with a committed lockfile; `packageManagerGuard` refuses a mismatched client |

---

## Where the real gaps are

Ordered by what would actually hurt. Everything else in this document is either covered or does not apply to this stack.

1. **History is an hourly sample, not an incident log.** Both surfaces now show it: `/admin/status` renders the last 24 checks as a strip with a degraded count, `/status` says "N of M checks" and never a percentage. Still missing: an hourly sample cannot see a short outage, there is no per-incident record with start and end, and nothing charts the SLOs in `docs/monitoring.md` over a longer window.
2. **No staging environment.** Retired deliberately this week: it was stale and there are no customers yet. The cost is that every change lands in front of users directly.
3. **Code review is not enforced.** Nothing requires an approval before `main`. The pre-commit gates and CI are the only controls.
4. **Two order-dependent tests were found and fixed by the nightly shuffle; one timing flake remains unexplained.** `recaptchaEnterprise.test.ts` statically imported a module with a module-level cache while `vi.resetModules()` only affects future imports (fixed: fresh import per test). `firebaseAdmin.test.ts` relied on a previous test's `afterEach` deleting `FIREBASE_ADMIN_PROJECT_ID` — the nightly workflow exports that variable as `"test"` for the whole job, so run first the emulator test read `"test"` instead of the `"demo-shipin"` default (fixed: the emulator block clears both env vars in `beforeEach`). Both reproduce locally under `--sequence.shuffle` (9/12 and 5/10) and pass after. Still unexplained is `dead-letters/route.test.ts`, which failed twice in unshuffled full runs and not since `testTimeout` was raised to 20 s — no error message was captured, so the cause is unknown until it recurs.
5. **No DAST and no penetration test.** SAST is now covered: CodeQL runs `security-extended` on every push, on PRs, and weekly, with findings in the Security tab. What remains is the attack side — nothing sends hostile traffic at the deployed Worker, and no third party has tried to break the money paths. CodeQL also cannot judge whether our own invariants hold; the tests in `tests/rules/` do that instead.
6. **Tax/VAT is absent.** Duty figures on marketing pages are informational.
7. **No full-text search.** Filtering is equality/range only.
8. **Soft deletes do not exist.** Deletion is immediate; recovery means restoring a backup.
9. **i18n covers one page.** The catalogue, locale cookie, switcher and Devanagari font exist and `/status` is fully bilingual (en + hi). The marketing, legal, signed-in and email surfaces are still English; legal should stay English-governing even when translated. Details and the rules for the next page are in `docs/I18N.md`.
10. **Raw log retention is short.** Cloudflare's window is still the only raw log store, and widening it is a plan change. What is fixed is that an outage no longer evaporates with the logs: `healthSnapshot` writes an hourly sample to `systemHealthHistory` for 30 days, so "was it degraded at 03:00 last Tuesday" has an answer. It is a sample, not the logs.

## Notes on this checklist's source list

The list this matrix answers repeated a block verbatim: `Point-in-Time Recovery`, `Testing Backup Restores`, `Data Retention Policies`, `Data Migration Scripts`, `Zero-Downtime Migrations`, `Key-Value Stores`, `Redis`, `Object Storage`, `Presigned URLs`, `Image Optimization` and `Video Streaming` each appeared twice. They are covered once, in §6 and §7, rather than duplicated.
