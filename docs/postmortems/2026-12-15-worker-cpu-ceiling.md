# Postmortem: Worker invocations capped at 10 ms CPU (RESOLVED 2026-12-18)

**Date:** 2026-12-15
**Severity:** S1 — every request returns 503 or 500; the site is down
**Duration:** detected ~17:55 UTC → root cause confirmed 18:15 UTC; degraded (200 sparse / 503 under burst) until the CPU limit increase was granted, verified 2026-12-18 ~15:35 UTC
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

**Confirmed: the account is on the Workers Free plan, which allows 10 ms of CPU per
invocation, and this app needs 11–809 ms.** The account's subscription list shows
only R2 Paid; the user confirmed there is no paid plan and none is wanted.

Why it broke at 17:55 rather than at deploy time: Cloudflare gives each isolate a
*rollover bank* of CPU time. Unused time from a cheap request is banked; an
expensive request spends it; a fresh isolate starts with a large initial bank "to
make up for the first few requests being slower". So the app has been running on
borrowed time — a sparse site creates fresh isolates whose initial bank absorbs
the cost. Once requests arrive close enough together to reuse an isolate, the bank
drains and every request dies with `exceededCpu`.

Measured with `wrangler tail` after an idle period (each value is the first
request on a fresh isolate, so it includes startup; the warm figures are from
repeated requests):

| Route | CPU (first request) | Notes |
|---|---|---|
| `/login` | 11 ms | cheapest page in the app — already over the 10 ms limit |
| `/pricing` | 16 ms | |
| `/api/health` | 55 ms | 9–10 ms warm, then killed at the cap |
| `/status` | 238 ms | live check + history + SSR |
| `/` | 278 ms | React SSR of the landing page |
| `/robots.txt` | 18 ms | |

Cron Trigger invocations have the same 10 ms limit on Free, so the eight scheduled
jobs (quote expiry, outbox, PayPal sweep, reconcile, wallet invariants, retention,
inspection sweep, health snapshot) are on the same borrowed time.

This is structural, not a regression from the i18n change: rolling back to the
version deployed at 16:40 failed identically, and the framework floor (Next.js
request handling plus proxy) is ~10–11 ms before any page renders.

### Measuring it again

`scripts/measure-worker-cpu.mjs` tails `shipin-web`, probes each route twice
(once for the cold isolate, once for the warm cost) and prints `outcome` and
`cpuTime` per route. Run it before and after a limit-increase decision, and after
any change that touches the request path — a run where every invocation is
`ok` proves nothing on its own while the rollover bank is fresh, which is why
the numbers matter more than the outcomes.

### What was ruled out

- Deploy: version `dc82d157` (16:40, before i18n) fails identically.
- Open redirect in `/api/locale`: the `//evil.example` probe produced
  `https://<host>/evil.example` — same origin, not a redirect off-site. The
  differing responses in that probe were the CPU failure, not the route.
- Static assets: `/favicon.ico` still returns 200 while the Worker is failing,
  because the assets binding answers without invoking the Worker.

## Resolution (2026-12-18)

Cloudflare granted the CPU limit increase. It is an account-level override, not
a plan change: `/accounts/…/subscriptions` still lists only **R2 Paid**.

Verified from outside the app:

- `node scripts/measure-worker-cpu.mjs`: all 10 probes `ok`, including `/status`
  at **393 ms** warm CPU and `/api/health` at 129 ms — every one above the old
  10 ms ceiling.
- 30 concurrent requests across `/`, `/status`, `/api/health`, `/pricing`,
  `/login`: **30/30 → 200**, no `503 error code: 1102` (previously a burst
  drained the isolate's rollover bank and everything failed at once).
- `wrangler tail` during that burst: 30 invocations, outcomes `ok: 30`, **max
  `cpuTime` 647 ms**, every invocation over 10 ms.

Baseline after resolution (2026-12-18, from the probe above):

| Route | Cold CPU | Warm CPU |
|---|---|---|
| `/` | 450 ms | 19 ms |
| `/pricing` | — | 18–26 ms |
| `/login` | — | 17–28 ms |
| `/status` | — | 85–393 ms |
| `/api/health` | — | 53–129 ms |

Cold median 450 ms, warm median 28 ms. The burst's max of 647 ms is still
comfortably under the requested 1000 ms, so there is roughly 1.5× headroom on
the worst observed invocation.

No application code changed for the resolution. The two bundle cuts made while
waiting (4b, 4c) reduced upload 45 180 → 27 386 KiB and remain in place.

## Action items

| # | Priority | Action | Owner | Due |
|---|---|---|---|---|
| 1 | P1 | *Done 2026-12-18:* requested and granted. **Manage account → Settings → Limits** (self-serve since 2026-12-08), limit *Workers CPU time per invocation* (and per Cron Trigger), 10 ms → 1000 ms. Granted as an account-level override; the answer to "which limit?" was **Other** | account owner | done |
| 2 | P1 | *Not needed:* fallback host if the increase was refused (Netlify Free — `@opennextjs/netlify`, seconds-level function CPU; or static-only marketing site) — the increase was granted, so no migration was scoped | account owner | closed |
| 3 | P2 | *Not needed:* split marketing pages into a static-only deployment — only relevant on Free's 10 ms ceiling | engineering | closed |
| 4 | P2 | Reduce warm request CPU where it is cheap: Sentry server instrumentation, proxy work per request, and the AOT warmup measured on cold isolates | engineering | backburner |
| 4b | — | *Done:* moved rate-limit uid verification out of firebase-admin. The proxy's `verifyBearerUid` called `firebase-admin/auth`, pulling firebase-admin, @google-cloud, google-gax, @grpc and protobufjs into the middleware bundle. `lib/firebaseIdToken.ts` verifies the RS256 token locally (WebCrypto + cached Google JWKS, same claim checks). Middleware handler 9.04 MB -> 0.71 MB; upload 45 180 -> 35 078 KiB (gzip 7 187 -> 5 952). | | done |
| 4a | — | *Tried and reverted:* aliasing `@sentry/nextjs` to Sentry's edge build in `next.config.ts` (Turbopack `resolveAlias`). Measured no change — 45 179 → 45 180 KiB upload. Turbopack only supports the `browser` condition, so `{ default: … }` was silently ignored; the Node SDK *was* in the bundle, in two 1.4 MB server chunks (see 4c) | | done |
| 4c | — | *Done:* removed the Node Sentry SDK from the server bundle. `instrumentation.ts` imported `@sentry/nextjs` only for `captureRequestError`, and `sentry.server.config.ts` (Node init, never run under workerd) pulled in the same Node build — Turbopack emitted it as two 1.4 MB chunks that OpenNext copied into the Worker. New `lib/requestErrorReporting.ts` re-creates `captureRequestError` on the Cloudflare client (`withScope` + `captureException` with the `on_request_error` mechanism, same prerender-digest filter), `sentry.server.config.ts` deleted. Server `handler.mjs` 32.7 → 18.4 MiB; upload 35 078 → 27 386 KiB (gzip 5 952 → 4 371, −27%). Cost: a plain Node process no longer reports server errors to Sentry itself | | done |
| 5 | P2 | Health probe: distinguish `1102 / exceededCpu` from an application error so a plan limit is not read as an app outage | engineering | after 1–2 |
| 6 | P2 | *Done:* `docs/OPERATIONS.md` §4c records the 1102 runbook and points at this postmortem | engineering | done |

## What went well

The rollback path worked and was fast enough to rule the deploy in/out within
minutes, and `wrangler tail` reported `outcome` and `cpuTime` per request without
any extra instrumentation.

## What went poorly

No monitoring fired: the only signal was a manual `curl`. The deploy health gate
will now fail every deploy (health endpoint returns 503), which is correct but
was not the thing that told us about the outage.
