# Runbook: Incident

Short version. Full detail: [OPERATIONS.md §6](../OPERATIONS.md#6-on-call-quick-reference)
and [§9](../OPERATIONS.md#9-personal-data-breach-response) for data breaches.

## First 10 minutes

1. **Triage**:
   `curl -s https://shipin-web.contact-shipin.workers.dev/api/health | jq` —
   status, Sentry boot, MFA denylist mode, rate limiter health.
2. **Errors**: worker logs in the Cloudflare dashboard (Workers → shipin-web →
   Logs), plus the error counters in `/api/health`. Until `@sentry/cloudflare`
   is added, Sentry does not receive server errors from Workers.
3. **Recent deploys**: if a deploy is the likely cause,
   [roll back](rollback.md) before diagnosing.

## Common failures → where to look

| Symptom | Runbook |
|---|---|
| Sign-in spike of 401/429 | [OPERATIONS.md §5](../OPERATIONS.md#5-rate-limiting-in-production) |
| Admin locked out entirely | [OPERATIONS.md §6](../OPERATIONS.md#6-on-call-quick-reference) (Upstash denylist) + §7 break-glass |
| Customer cannot verify email | [OPERATIONS.md §8](../OPERATIONS.md#8-a-customer-cannot-verify-their-email) |
| "App attestation failed" | [OPERATIONS.md §4b](../OPERATIONS.md#4b-app-attestation-failed-is-usually-the-bot-not-the-config-2026-11-28) |
| Payments not settling | [OPERATIONS.md — Payment reconciliation](../OPERATIONS.md#payment-reconciliation--running-it-by-hand) |
| Personal data breach | [OPERATIONS.md §9](../OPERATIONS.md#9-personal-data-breach-response) |

## Escalation

Payment failures → PayPal status page → Upstash status page. Single-admin
shop: the operator is also the on-call; keep the break-glass path (§7)
reachable from a second device.

## After the incident

Write what happened and what changed into the relevant
[OPERATIONS.md](../OPERATIONS.md) section (dated, like the existing entries),
and file the follow-up as an issue. If Sentry caught it, link the issue id.

Then fill in the [postmortem template](postmortem-template.md) — copy it to
`docs/postmortems/YYYY-MM-DD-<short-name>.md` within a week. Impact numbers,
detection gap, root cause, and follow-ups with owners; blameless by rule.
