# Postmortem: Worker invocations capped at 10 ms CPU (OPEN)

**Date:** 2026-12-15
**Severity:** S1 — every request returns 503 or 500; the site is down
**Duration:** detected ~17:55 UTC → root cause confirmed 18:15 UTC; the site returns 200 while traffic is sparse and 503 under any burst. **Not fixed** — see Root cause and Action items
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

## Action items

| # | Priority | Action | Owner | Due |
|---|---|---|---|---|
| 1 | P1 | Request a limit increase from the dashboard: **Manage account → Settings → Limits** (self-serve since 2026-12-08). Free, no plan change. Copy for the form: limit *Workers CPU time per invocation* (and per Cron Trigger), current **10 ms**, request **1000 ms**. Justification: Next.js 16 app on OpenNext with Firestore; measured with `wrangler tail` — cheapest page 15 ms, `/api/health` 62 ms, `/pricing` 274 ms, `/status` 451 ms, `/` 286 ms, cold isolate 600–800 ms; low volume (<1k req/day) | account owner | now |
| 2 | P1 | Decide the fallback if no increase is granted: (a) move the Next app to a free Node-SSR host (Netlify Free — `@opennextjs/netlify`, commercial use permitted, functions have a seconds-level CPU budget), or (b) accept that Workers Free can only serve a static site | account owner | this week |
| 3 | P2 | If staying on Workers Free: split the public marketing pages into a static-only deployment (served by the assets binding, zero Worker CPU) and keep the dynamic app where it can run | engineering | after 2 |
| 4 | P2 | Reduce warm request CPU where it is cheap: Sentry server instrumentation, proxy work per request, and the AOT warmup measured on cold isolates | engineering | backburner |
| 4b | — | *Done:* moved rate-limit uid verification out of firebase-admin. The proxy's `verifyBearerUid` called `firebase-admin/auth`, pulling firebase-admin, @google-cloud, google-gax, @grpc and protobufjs into the middleware bundle. `lib/firebaseIdToken.ts` verifies the RS256 token locally (WebCrypto + cached Google JWKS, same claim checks). Middleware handler 9.04 MB -> 0.71 MB; upload 45 180 -> 35 078 KiB (gzip 7 187 -> 5 952). | | done |
| 4a | — | *Tried and reverted:* aliasing `@sentry/nextjs` to Sentry's edge build in `next.config.ts` (Turbopack `resolveAlias`). Measured no change — 45 179 → 45 180 KiB upload. Turbopack only supports the `browser` condition, so `{ default: … }` was silently ignored; the Node SDK *was* in the bundle, in two 1.4 MB server chunks (see 4c) | | done |
| 4c | — | *Done:* removed the Node Sentry SDK from the server bundle. `instrumentation.ts` imported `@sentry/nextjs` only for `captureRequestError`, and `sentry.server.config.ts` (Node init, never run under workerd) pulled in the same Node build — Turbopack emitted it as two 1.4 MB chunks that OpenNext copied into the Worker. New `lib/requestErrorReporting.ts` re-creates `captureRequestError` on the Cloudflare client (`withScope` + `captureException` with the `on_request_error` mechanism, same prerender-digest filter), `sentry.server.config.ts` deleted. Server `handler.mjs` 32.7 → 18.4 MiB; upload 35 078 → 27 386 KiB (gzip 5 952 → 4 371, −27%). Cost: a plain Node process no longer reports server errors to Sentry itself | | done |
| 5 | P2 | Health probe: distinguish `1102 / exceededCpu` from an application error so a plan limit is not read as an app outage | engineering | after 1–2 |
| 6 | P2 | `OPERATIONS.md`: record the incident summary pointing at this postmortem | engineering | on resolution |

## What went well

The rollback path worked and was fast enough to rule the deploy in/out within
minutes, and `wrangler tail` reported `outcome` and `cpuTime` per request without
any extra instrumentation.

## What went poorly

No monitoring fired: the only signal was a manual `curl`. The deploy health gate
will now fail every deploy (health endpoint returns 503), which is correct but
was not the thing that told us about the outage.
