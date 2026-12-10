# Monitoring — SLOs and alert thresholds

What we promise, how it is measured today, and what pages. Detail lives in
[OPERATIONS.md §4](../OPERATIONS.md#4-monitoring-and-alerting); symptom →
action lives in [runbooks/](runbooks/).

## SLOs

| # | Objective | Target | Measured by | Today |
|---|---|---|---|---|
| S1 | Platform serves traffic (`/api/health` returns 200 with `status: "healthy"`) | 99.5% of minutes per month | UptimeRobot keyword monitor on `/api/health` (keyword `healthy`, alert when absent — the endpoint always answers 200, so a status-code monitor would never fire) | monitor configured manually; no historical rollup yet |
| S2 | Sign-in gate latency (`/api/auth/login-intent`) | p95 < 1.5 s | Sentry traces (`httpIntegration`), sampled 10% in production | 0.24 s warm / 0.51 s idle after the bom1 region move |
| S3 | Captured PayPal payments recorded in Firestore | 99% within 60 min of capture | hourly sweep + `system/cronHeartbeats`; reconciliation sweep reports drift | reconciler runs daily; no automated % metric yet |
| S4 | Scheduled jobs run on schedule | no job stale beyond one interval (3 missed hourly ticks / 30 h daily) | `/api/health` → `crons.stale`, which degrades the probe | wired |
| S5 | Wallet ledger invariants hold | 100% — any violation is an incident | daily invariant sweep (409 + drift report on failure) | wired |
| S6 | Nightly backup lands in R2 | snapshot heartbeat < 30 h old every day | `firestoreBackup` heartbeat in `/api/health` | wired |

Error-budget note: S1's budget (0.5%/month ≈ 3.6 h) is spent by deploys and
Upstash blips; if two rollbacks happen in a month, freeze feature deploys
until the budget recovers.

## Alert thresholds

### Wired today

| Signal | Threshold | Channel | Runbook |
|---|---|---|---|
| Health probe | 2 consecutive failures, or `status !== "healthy"` | uptime monitor | [runbooks/incident.md](runbooks/incident.md) |
| Cron job red run | any failed run | `ALERT_WEBHOOK_URL` (Discord, configured 2026-12-03) + job summary | [OPERATIONS.md §4](../OPERATIONS.md#4-monitoring-and-alerting) |
| Cron job skipped | job stale past interval (health degrades) | uptime monitor on health + `cron-watchdog` workflow re-dispatches the stale job and alerts Discord | [OPERATIONS.md §4](../OPERATIONS.md#4-monitoring-and-alerting) |
| App Check rejection spike | spike vs baseline | Discord webhook (`appCheckMetrics`) | [OPERATIONS.md §4b](../OPERATIONS.md#4b-app-attestation-failed-is-usually-the-bot-not-the-config-2026-11-28) |
| Uncaught errors / unhandled route errors | any (Sentry issue, High-ranked ones notify) | Sentry email | [OPERATIONS.md §12](../OPERATIONS.md#12-error-tracking-with-sentry-2026-12-28) |
| PayPal webhook signed payload without event id | any occurrence (`PAYPAL_WEBHOOK_MISSING_EVENT_ID`) | Sentry `critical` | treat as an incident, not noise |

### Backlog (add in this order — from OPERATIONS.md §4)

1. Payment degradation: alert when `POST /api/paypal/*` 5xx rate > 2% over
   5 min, or any webhook verification failure.
2. Email/WhatsApp delivery: alert on any provider 5xx in production.
3. Redis fail-closed: alert on `status == "degraded"` (Upstash dashboard
   covers the provider side).
4. Latency budget: alert when p95 on `/api/paypal/*` exceeds 3 s.
5. Synthetic checkout: scheduled sandbox end-to-end (create → capture) —
   the only proof payments work end to end.

## Where the numbers come from

- `/api/health` — always 200; read the body (`status`, `crons.stale`,
  `mfaDenylist`, `rateLimiter`, Sentry boot diagnostics).
- Sentry — issues per release (`VERCEL_GIT_COMMIT_SHA`), traces for latency.
- GitHub Actions run history + job summaries — cron outcomes.
- Vercel Analytics / Speed Insights — audience and Core Web Vitals.

## Log retention

What is kept, where, and for how long — reviewed whenever a log sink changes:

| Sink | What it holds | Retention | Controlled by |
| --- | --- | --- | --- |
| Vercel runtime logs | Request logs, `console.*` output | Provider default (recent logs only; not queryable long-term) | Vercel plan |
| Sentry | Errors, traces, session replay off | 90 days (team default) — check the org settings when the plan changes | Sentry org |
| Firestore `adminAuditLog` | Admin actions, immutable by rules | Indefinite — audit records are the accountability record, deletion is a compliance decision, not a storage one | This repo's rules |
| Firestore `system/cronHeartbeats` | One doc per cron run | Indefinite (small); the watchdog reads freshness | This repo |
| GitHub Actions logs | CI and cron job output | 90 days (repo default) | GitHub settings |

PII never enters any of these: `lib/logger.ts` redacts before write and Sentry
is configured with PII redaction (`SECURITY_AUDIT.md` §PII). A log sink that
starts storing raw customer data is a data-model change and follows the
migration + rules-update procedure, not a console toggle.

## Review cadence

Re-read this page whenever a scheduled job, a money path, or an alert
channel changes. The SLO table is honest about what is not yet automated —
update it rather than letting it rot.
