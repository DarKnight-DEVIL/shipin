# ShipIN Playbook Baseline

This is the project-specific application of **“Vibe Coding a Real SaaS: The 15-Layer Playbook.”** The PDF is the reference; this document is the working baseline for ShipIN.

Source extraction (local only): `.firecrawl/vibe-coding-real-saas-playbook.md`

## Operating loop

For every non-trivial task:

1. Plan first. State the problem, affected surfaces, risks, and verification path.
2. Review the plan before editing.
3. Implement in small, reviewable diffs on a branch.
4. Verify the work with the gates below.
5. Review the diff and record the decision in the right doc.
6. Never claim completion while a gate is red or a test is skipped without an explicit reason.

## Required gates

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build` when the change touches build output, routes, environment, bundling, or deployment.
- Targeted tests first, then the full suite when the change is shared or non-local.
- `npm run test:coverage` when touching code covered by the per-file thresholds.
- `npm run check:workflows`, `npm run check:money-globs`, `npm run check:orphan-modules`, or the matching `check:*` script when the change touches the corresponding surface.

When finishing work, report:

- files changed and why,
- commands run and their results,
- assumptions made,
- anything skipped, stubbed, mocked, or hard-coded,
- decisions that need owner confirmation.

## Concept coverage

`docs/engineering-coverage.md` maps a 111-concept backend/distributed-systems
list onto this repository row by row: what is implemented, what the platform
provides, and where the real gaps are. It is the reference for "do we have X?"
questions that the 15 layers are too coarse to answer. The remaining gaps and
partial-completion decisions live in `docs/DECISIONS-OPEN.md`.

## 15-layer status

| Layer | Status | ShipIN evidence | Main gap or owner decision |
| --- | --- | --- | --- |
| 1. System design | Addressed | `PRODUCT.md`, `docs/SYSTEM-DESIGN-MAP.md`, `docs/ARCHITECTURE.md` | Keep year-one load and non-goals current as the product grows. |
| 2. System architecture | Addressed | Modular Next.js monolith, `src/features/*`, Firestore, R2, PayPal, Upstash, GitHub Actions; client/admin boundary enforced by `check:client-admin-boundary` in CI (ADR 0012) | Record larger architecture decisions as ADRs instead of only prose docs. |
| 3. Databases & storage | Addressed | Firestore, R2, `firestore.indexes.json`, list caps, migrations, nightly backup | Money minor-unit cutover still needs the documented dry-run → apply → flip sequence. |
| 4. Auth & permissions | Addressed | Firebase Auth, Admin SDK, `requireAuth`, `requireAdmin`, MFA, Firestore rules tests, role × route matrix in `docs/permissions.md` backed by `src/config/policy.ts` and a cross-user suite | Handlers still enforce per route; the matrix is the oracle, so a new route must land in it (the tests fail otherwise). |
| 5. APIs & backend logic | Addressed | `docs/API.md`, route classification, Zod validation, `withErrorHandler`, idempotent PayPal paths | Keep route classification, validation, and money-path markers in lockstep with new endpoints. |
| 6. Frontend | Addressed | Next.js App Router, Tailwind v4, `DESIGN.md`, bundle budgets, Playwright, axe-core | Continue checking 375px, keyboard-only, and offline/error states on important screens. |
| 7. CI/CD & version control | Addressed | `.github/workflows/ci.yml`, SHA-pinned actions, Conventional Commits, `DEPLOYMENT.md`, `.githooks/pre-commit` (secret patterns, Prettier, ESLint on staged files) | The hook is bypassable and local; CI stays authoritative for secrets, formatting, lint and tests. |
| 8. Testing | Addressed | Vitest, Playwright, Firestore/Auth emulators, coverage floors, shuffled and security suites | A bug fix without a regression test is not finished. |
| 9. Hosting & cloud | Addressed | Cloudflare Workers, Firebase, Upstash, R2, env validation, `docs/OPERATIONS.md` | Decide whether a durable staging environment is needed beyond emulators and preview deploys. |
| 10. Security | Addressed | `SECURITY_AUDIT.md`, App Check, CSP/HSTS, secret scanning, dependency gate, Firestore rules | Document the accepted residual risks: `unsafe-inline`, no WAF, and no uploaded source maps. |
| 11. Rate limiting | Addressed | Upstash-backed limiter required in production, per-purpose budgets, 429 + `Retry-After` | Add plan-based limits only if ShipIN moves to multi-tier customer quotas. |
| 12. Caching & CDN | Addressed | Cloudflare CDN, immutable static assets, `no-store` for personalised data, bounded tracking caches | Do not add shared tenant-data caching without org-scoped keys and invalidation tests. |
| 13. Error tracking & logs | Addressed | Structured JSON logger, `/api/health`, Discord alerts, request IDs, Sentry across server/browser/edge with PII redaction and request-id correlation | Keep the DSN fingerprint check in mind when rotating; source maps await an auth token. |
| 14. Monitoring & alerts | Addressed, no status page | Health probes, cron heartbeats, Lighthouse budget, load docs, operations runbook, Sentry default alerting, SLOs and thresholds in `docs/monitoring.md`, per-alert procedures in `docs/runbooks/` | SLOs are targets measured by the external probe; payment-path threshold alerting shipped (error-watch cron, 2026-12-06); email/WhatsApp provider alerting shipped with it (2026-12-06); Redis fail-closed shipped with them (2026-12-06, four overlapping mechanisms); latency remains backlog (§4) and the synthetic checkout is built nightly against staging, waiting on a sandbox buyer secret. A customer-facing status page is still later. |
| 15. Scaling | Addressed for current stage | Load tests, k6/Node runners, performance budgets, Firestore caps, bounded queries | Re-run load tests at 10x before major traffic campaigns or pricing changes. |

## Pre-launch checklist

Use the playbook’s pre-launch checklist as the release gate:

- cross-tenant / cross-user access is tested and blocked,
- auth uses Firebase Auth; no custom password handling is re-introduced,
- every endpoint validates input and authorizes on the server,
- payments are driven by verified, idempotent PayPal webhooks and transactions,
- CI blocks failing tests and the deploy path has a rollback story,
- critical flows are covered by E2E tests,
- staging/production separation is understood, including emulators vs real projects,
- backups exist and a restore has been exercised,
- security review and dependency audit are current,
- the app runtime uses the least-privilege service account
  (docs/runbooks/least-privilege-service-account.md — not the App Engine
  default / Editor-role account),
- rate limits are active on auth and expensive endpoints,
- tenant/user data is not cached at a shared layer,
- errors and logs are structured, redacted, and reachable,
- alerts and runbooks exist for the conditions that page a human,
- load test numbers exist for the current expected traffic,
- provider billing alerts are configured,
- legal pages are published and current.
