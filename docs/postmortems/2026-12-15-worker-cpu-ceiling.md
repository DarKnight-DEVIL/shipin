# Postmortem: Worker invocations capped at 10 ms CPU (OPEN)

**Date:** 2026-12-15
**Severity:** S1 — every request returns 503 or 500; the site is down
**Duration:** detected ~17:55 UTC → **unresolved**
**Author:** on-call (agent session)

## Summary

Every Worker invocation began returning Cloudflare `503 error code: 1102` at
about 17:55 UTC. `wrangler tail` shows `outcome: exceededCpu` with `cpuTime`
stopped at 9–10 ms. That is the Workers **Free plan's** per-invocation CPU limit.
Static assets still serve (200), so only the Worker is affected.

No deploy caused it: the version running at 17:54 (`b202caaa`) logged
`outcome: ok, cpuTime: 809 ms` at 17:54:48 UTC, then the same version at 17:57
was killed at 10 ms. Rolling traffic back to the 16:40 version (`dc82d157`,
deployed before the i18n change) failed identically, and traffic was restored to
`b202caaa`.

## Evidence

| Time (UTC) | Observation |
|---|---|
| 17:51:43 | Deploy `b202caaa` (commit `3ce14048`) succeeds; health gate passes |
| 17:52–17:54 | Live checks pass: `/status` renders English and Hindi, `POST /api/locale` returns 303 |
| 17:54:48 | `wrangler tail`: `/api/health` `outcome: ok`, `cpuTime: 809`, `wallTime: 1070` |
| ~17:55 | First `503 error code: 1102` across all routes, including `/api/health` |
| 17:57 | `wrangler tail`: `outcome: exceededCpu`, `cpuTime: 10` (limit reached) |
| 17:58 | Rollback to `dc82d157` (pre-i18n, 16:40) — identical 503s → not the code change |
| 17:59 | Traffic restored to `b202caaa` |
| 18:0x | `GET /accounts/…/subscriptions` → only **R2 Paid**; **no Workers Paid subscription** |
| 18:0x | Cloudflare status page: overall *Partially Degraded Service*; component **Workers: degraded_performance** |

## Root cause

**Not yet confirmed.** Two candidates, both outside the repository:

1. **The account is on Workers Free (10 ms CPU).** The subscriptions API lists
   only R2 Paid. This app cannot run under 10 ms: a cold isolate costs ~800 ms
   CPU for the protobuf AOT warmup, and even a warm `/api/health` needs 9–10 ms.
2. **A Cloudflare Workers degradation is mis-enforcing the CPU limit.** The
   Workers component is marked `degraded_performance`, and the *same* code ran at
   809 ms CPU six minutes before being killed at 10 ms.

The second is more consistent with the timeline unless the plan lapsed at ~17:55;
the account owner needs to check the dashboard.

## Action items

| # | Priority | Action | Owner | Due |
|---|---|---|---|---|
| 1 | P1 | Confirm in Cloudflare dashboard whether Workers Paid is still active for account `6af545db32a17ff5250be122ed5405a4`; re-subscribe if lapsed ($5/mo, 30 s CPU limit) | account owner | now |
| 2 | P1 | If Paid is active, open a Cloudflare support ticket citing `outcome: exceededCpu at cpuTime 10 ms` at 17:57 UTC vs `cpuTime 809 outcome ok` at 17:54:48 UTC, Worker `shipin-web` | account owner | now |
| 3 | P2 | Add a health-check probe that distinguishes `1102 / exceededCpu` from an application error so this is not read as an app outage | engineering | next deploy |
| 4 | P2 | Reduce cold-start CPU: the AOT protobuf warmup is the bulk of ~800 ms; a warm-isolate-only path is not viable on the free tier | engineering | after 1–2 |
| 5 | P2 | `OPERATIONS.md`: record the incident entry once resolved | engineering | on resolution |

## What went well

The rollback path worked and was fast enough to rule the deploy in/out within
minutes, and `wrangler tail` reported `outcome` and `cpuTime` per request without
any extra instrumentation.

## What went poorly

No monitoring fired: the only signal was a manual `curl`. The deploy health gate
will now fail every deploy (health endpoint returns 503), which is correct but
was not the thing that told us about the outage.
