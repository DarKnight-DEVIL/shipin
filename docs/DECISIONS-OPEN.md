 # Open decisions register

Every row in `docs/engineering-coverage.md` marked **Gap** — and every partial
whose missing half is not a coding task — lands here with the decision it
needs, the cost of doing it, and the cost of not doing it. A row leaves this
register when the decision is made: either the work happens (and the coverage
row flips to In place) or the owner records "accepted as-is" with a date.

The point of this file is that "we know about it" must be visible. A gap that
lives only in an engineer's head is a gap nobody decided on.

Owner sign-off column: the owner marks ✅ with a date when the decision is
made. Nothing in this file blocks CI; everything in it should block a
clear conscience.

## Gaps needing a decision

| # | Concept | Why it is a gap | What doing it takes | What not doing it risks | Recommendation | Owner sign-off |
|---|---|---|---|---|---|---|
| 1 | WAF / firewall rules | No Vercel Firewall/WAF rules; CSP, HSTS and the CORS allowlist are the edge controls | ~1 h in the Vercel console: enable Firewall, add rate rules per path class, challenge rules for auth endpoints | A flood spread across many IPs is bounded only by per-address limits, not at the edge | Do it — cheap, reversible, no code | pending |
| 2 | PITR (point-in-time recovery) | Spark plan has no PITR; nightly R2 snapshot is the only recovery point | Upgrade to Blaze (~$ ÷ usage), enable PITR on Firestore (7-day window) | A bad write between snapshots can only be fixed by hand; RPO is 24 h instead of minutes | Do it when the product takes real money volume; until then the restore drill covers the nightly path | pending |
| 3 | External penetration test | Security suites + audit are self-performed | Vendor engagement, ~2–5 days, fixed scope: auth, money paths, R2 access, admin surface | Unknown unknowns in the highest-stakes paths | Do it once before scaling marketing spend; annually after | pending |
| 4 | Customer-facing status page | Playbook layer 14: "no status page" | A public page fed from the cron heartbeat summary or a third-party status host; COMPLIANCE-WEB review required (public page + statements) | During an outage, support answers "is it down?" one ticket at a time | Wait until customer volume makes the ticket load real; the internal `/api/health` + runbooks cover operations today | pending |
| 5 | Passkeys (WebAuthn) | Password + Google OAuth + TOTP MFA are the credentials; no passkey support | Firebase Auth has no first-class passkey flow; means a third-party auth provider or a custom WebAuthn server — a large change touching the auth architecture | Phishing-resistant auth stays unavailable; TOTP MFA (required for admins) is the current control | Defer — the auth architecture decision is bigger than the feature; revisit when Firebase ships native support or the product adds B2B | pending |
| 6 | Sales tax / VAT | No tax engine; order totals are quoted without tax line items | A tax provider (TaxJar/Avalara) or jurisdiction-specific rules; invoice changes; money-path invariants | Selling into the EU/UK without VAT handling is a compliance exposure, not a UX gap | Decide at the same time as the market-expansion decision — it is not a code task to start early | pending |
| 7 | Canary releases | Deploys are atomic promote/rollback; no traffic split | Vercel does not support true canary on this plan; would need Skew Protection + staged domains or a proxy-level split | A bad deploy hits 100% instantly; rollback is the mitigation (fast, documented) | Accept as-is while a single-operator rollback path is minutes; revisit at higher traffic | pending |
| 8 | Infrastructure as Code | Vercel/Firebase/Upstash configured in consoles; documented in DEPLOYMENT.md prose | Terraform (or vercel/firebase CLIs scripted) for the full environment; days of work plus ongoing discipline | Environment reconstruction depends on a document staying current | Start with the *next* new environment piece (a new provider, a new domain) done as code, and grow it — a big-bang Terraform migration is not worth the risk | pending |
| 9 | OpenAPI spec | docs/API.md is generated human-readable; no machine-readable spec | A generator pass over the route classification + Zod schemas, or hand-written spec with a drift test | No external consumers exist, so nobody is blocked today | Defer until there is an external API or a codegen need; the API.md drift test keeps the human doc honest meanwhile | pending |
| 10 | GDPR self-serve deletion | Export is self-serve (`/api/user/export`); deletion goes through admin (`user.account.delete` audit trail) | A self-serve delete flow with cooling-off, active-request handling (money!), and the same cascade the admin delete uses | A regulation-exposure if the product scales in the EU; today support-mediated deletion is documented | Do it properly in a dedicated change with the money-path review — do not rush it into a batch | pending |
| 11 | Offline support | No service worker; error states handled instead | Workbox/SWR offline shell for the platform surface | Weak value for a checkout-and-track product that requires fresh server state | Accept as-is; revisit only if a mobile-wrapper product ships | pending |
| 12 | Production p99 alerting | p99 exists in the load harness and Sentry traces, but no live percentile alert | Extend the error-watch cron to pull Sentry latency distributions per endpoint and alert on threshold | A latency regression is caught by users before it is caught by us | Do it with the next error-watch cron change (same file, same pattern) | pending |
| 13 | Chaos engineering | Provider outage paths are documented (fail-open limiter, fail-closed denylist) but not exercised end to end | A scheduled fault-injection run against staging: Redis outage, provider 5xx, clock skew | The documented degrade behaviour could rot unnoticed | Fold into the existing load-test cadence: one fault-injection scenario per load run | pending |
| 14 | Pub/Sub, SSE, event bus | No fan-out beyond the outbox; no realtime UI | Real infrastructure work with no consumer | None today — nothing needs it | Keep as Gap until a feature needs it; the outbox covers the only async work | pending |

## Platform decision: Cloudflare Workers is the production host (2026-12-11)

The migration is decided and the blocker is gone. Firestore now runs on workerd
through the AOT codegen patch and the response-body feeder (ADR 0013), the
Worker serves production-shaped traffic, and the repository deploys to it from
`main` (`.github/workflows/cloudflare-deploy.yml`). ADR 0014 records the
decision; `docs/CLOUDFLARE-MIGRATION.md` holds the cutover checklist.

What is left is owner-side and is listed in ADR 0014: App Check enforcement
(verified in log mode on the Worker, enforced on Vercel), Sentry for Workers,
the image-optimizer decision, the Resend-only mail path, and repointing the
cron `PRODUCTION_URL` secret plus the PayPal webhook.

**The Vercel project stays until that list is done and the Worker has run a
clean week.** Deleting it first removes the rollback path and the crons' target.

Owner sign-off: ✅ 2026-12-11 (Cloudflare production, Vercel rollback-only).

## Partials upgraded this wave (for the record)

- **Feature flags** — implemented (`lib/featureFlags.ts`, admin routes, wired
  to broadcast + WhatsApp); PR feat/flags-and-breaker.
- **Circuit breakers** — implemented for non-critical outbound channels
  (`lib/circuitBreaker.ts`, wired to WhatsApp); money paths intentionally not
  covered.
- **Dead letter queues** — admin list + resend shipped (PR #83).
- **Postmortems** — template shipped (`docs/runbooks/postmortem.md`).
- **Log retention** — policy table shipped (`docs/monitoring.md`).
- **Email deliverability** — records runbook shipped
  (`docs/runbooks/email-deliverability.md`); the DNS records themselves remain
  a console task covered by that runbook.

## Review

Re-read this register whenever an incident postmortem produces an action item,
and at least quarterly. A decision made here updates
`docs/engineering-coverage.md` in the same change.
