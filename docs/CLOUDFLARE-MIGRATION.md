# Cloudflare Workers + Pages migration audit

Status: **spike scaffolded, runtime verification pending**. This document is
the evidence-based compatibility audit for moving ShipIN from Vercel to
Cloudflare Workers (via `@opennextjs/cloudflare`), decided in the platform
discussion of 2026-12. The repo evidence is concrete; where a behaviour is
assumed it says so.

## What is already in place on `spike/cloudflare-workers`

- `@opennextjs/cloudflare` + `wrangler` dev dependencies; `cf:build`,
  `cf:preview`, `cf:deploy` scripts.
- `open-next.config.ts` — minimal config, no incremental cache binding yet.
- `wrangler.jsonc` — `nodejs_compat`, assets binding, observability on.
- `src/lib/firebaseAdmin.ts` — `isCloudflareWorkers()` detection + Firestore
  `preferRest` transport **only under workerd**; the Vercel/Node deployment
  keeps its gRPC transport unchanged, so money-path behaviour does not move
  in the same change as the platform.

## Verified compatible (no change needed)

| Component | Why it transfers |
| --- | --- |
| Upstash Redis (rate limits, denylist, flags, breaker, idempotency) | HTTP-based SDK (`@upstash/*`), no sockets |
| PayPal REST integration | `fetch`-based via `fetchWithTimeout` |
| Resend email API | HTTP |
| HIBP prefix lookup, WhatsApp Cloud API, India Post feed | HTTP |
| Zod, React 19, Tailwind v4 | Runtime-agnostic |
| Cron jobs (8 GitHub Actions workflows) | They call HTTP endpoints with HMAC — independent of the host runtime |
| Firebase Auth client (browser sign-in) | Runs in the browser, unaffected |
| 84 prerendered pages + static assets | Served from Workers assets / CDN |
| `proxy.ts` security edge (CSP, HSTS, CORS, rate limit) | **Runs, with a caveat below** |

## Spike smoke-test results (local wrangler dev, Windows, 2026-12-10)

What the first local run established — three real platform fixes landed:

1. **`process.exit` in boot validation kills the worker** (observed: every
   route 500ed with `The Node.js process.exit(1) API was called`).
   `instrumentation.ts` `failBoot` now detects workerd via
   `lib/runtime.ts`'s user-agent check and throws instead — the misconfig
   surfaces as a thrown boot error and `/api/health` degraded, matching the
   documented trade. Vercel's fail-fast roll-back behaviour is unchanged.
2. **The Sentry Node SDK hangs workerd boot** (observed: boot never
   completed). OpenNext reports `NEXT_RUNTIME=nodejs` under Workers, so the
   Node config — whose OpenTelemetry instrumentation assumes real Node —
   loaded and blocked. Now gated off under `isCloudflareWorkers()`; Sentry
   on Workers needs `@sentry/cloudflare` (below).
3. **Firestore REST selection verified live**: a probe worker confirmed
   local workerd reports `navigator.userAgent === "Cloudflare-Workers"`, so
   `preferRest` engages on Workers and gRPC stays on Node.

Also verified: `opennextjs-cloudflare build` completes (after Windows
Developer Mode fixed the symlink `EPERM`), and static assets serve (200)
through the assets binding.

**Not yet verified: dynamic SSR routes.** Local `wrangler dev` returned 500
from the OpenNext handler on `/` and `/login`, and the local loop proved too
noisy to diagnose — repeated runs alternated between a full boot (all steps
logged, App Check initialized) and no boot at all, matching OpenNext's own
documentation that Windows support "is not guaranteed". The two live
suspects, both cheap to test on Linux CI, are: (a) App Check verification on
the first SSR request against dummy local credentials, and (b) residual
worker self-fetch behaviour — `global_fetch_strictly_public` was removed
from `wrangler.jsonc` because it can break OpenNext's internal fetch.

**Next step (decided): move verification to Linux CI.** Add a workflow job
that runs `npm run cf:build` + a `wrangler dev` smoke script on ubuntu — the
authoritative environment — before any further local debugging. The script
must kill wrangler by command line between runs: orphaned workerd instances
caused false hangs in the Windows loop.

## The flaky SSR 500 — current state (updated after premature "SOLVED")

After the dummy-URL fix below, the smoke ran **green once and red twice on
identical app code** — the failure is flaky, not deterministic. Red runs:
`/login` and `/` 500 in tens of milliseconds, no error from
`onRequestError`, nothing in the wrangler log. Silence plus flakiness means
the failure never reaches Next's error pipeline — it happens in the
OpenNext worker/proxy layer before (or outside) render error handling, and
it races with something at boot or first-request time.

One confirmed sub-finding stands: with the corrected dummy Redis URL, a
plain-Node `next start` with the same env renders `/login` and `/` at 200 —
the app is sound, and the failure is specific to the workerd/OpenNext layer
and intermittent there.

Next diagnostics, in order: (a) run the smoke N=5 times per CI run to
measure the flake rate instead of trusting single runs; (b) log at the
adapter level (`wrangler dev --show-logs` / debug mode) to see whether the
500 is produced by the proxy, the Next server, or the assets fallback;
(c) pin/upgrade the adapter — flaky behaviour in an experimental Node-proxy
path is exactly what patch releases fix.

### Root cause of the first, deterministic 500 (solved)

The smoke's own dummy Redis URL: the rate limiter's `isValidRedisUrl`
requires the hostname to match `*.upstash.io`; the original dummy failed
that shape check, `getRedis()` returned null, and the proxy's `auth-entry`
limiter hard-failed every dynamic request in production mode — exactly the
200 (static assets, no limiter) / 500 (every route, limiter) split. Found by
running the same build under plain Node with the same env, where Node
printed the stack workerd hid. Fixed: the dummy is now
`https://smoke-shipin.upstash.io`.

What the hunt bought regardless: three real platform fixes (failBoot's
`process.exit`, the Sentry Node SDK gate, Firestore `preferRest`), a clean
proxy ruling, and an `onRequestError` stack log so no SSR error is silent
again on any runtime.

Earlier eliminations (recorded because they were cheap and conclusive):

| # | Hypothesis | Experiment | Result |
|---|---|---|---|
| 1 | The Node proxy under the experimental adapter | Removed from build (contaminated by the URL bug; re-run clean) | **Ruled out twice** |
| 2 | The unbound incremental cache | `incrementalCache: "dummy"` | Not the cause; config kept |
| 3 | Windows-local instability | Same build on ubuntu CI | Reproduces cleanly on Linux |

## Requires change (verified gaps)

1. **Build on Windows is blocked — environmental, not code.**
   `opennextjs-cloudflare build` fails with `EPERM` creating symlinks (Sentry's
   standalone `server-runtime-injection`). Windows needs Developer Mode
   enabled for symlink creation, or the build runs on Linux CI instead.
   Recommended: make CI (`cf:build` on ubuntu) the authoritative build check;
   optionally enable Developer Mode locally.

2. **SMTP mailer path cannot run on workerd.** `nodemailer` needs raw TCP
   sockets (`lib/mailer.ts` line 161). The Resend HTTP path is the primary
   and stays; before the cutover, deployment env must guarantee
   `RESEND_API_KEY` is set and the SMTP fallback is treated as
   Vercel-only. Fail behaviour if SMTP is somehow selected on Workers:
   a runtime `CONFIG_ERROR`-shaped failure, caught by the existing mailer
   error handling (verify with a test during the spike).

3. **`next/image` optimization.** OpenNext's image optimization needs Cloudflare
   Images (paid) or a custom loader (e.g. Cloudflare Image Resizing). ShipIN's
   images are inspection photos in R2; the interim answer is the existing
   `unoptimized`-style loader or R2+transform worker. Decide before cutover;
   not a blocker for the smoke test.

4. **Sentry needs the Cloudflare SDK.** The Node SDK is gated off on Workers
   (above). `@sentry/cloudflare` is the supported path for spans/errors on
   workerd; until it is added, server errors on Workers reach logs but not
   Sentry, so the error-watch cron's thresholds must not be relied on for a
   Workers deployment.
5. **`maxDuration` route configs are Vercel-only.** The 14 routes carrying
   `maxDuration` need equivalent wall-clock budgets verified under Workers'
   CPU model. The 10 ms free-plan CPU cap is **per-request compute**, not
   wall-clock: Firestore/PayPal/Redis waits are I/O, not CPU. The pages that
   *compute* — React-PDF invoice generation (`InvoicePDF.tsx`,
   `QuotePanel.tsx`, admin request page) — are the real 10 ms risk on the
   free plan. Measure before relying on them on Workers free; paid Workers
   (5 USD/mo) raises the cap to 30 s CPU if needed.

## The one structural risk: `proxy.ts`

ShipIN's security edge (auth presence, rate limiting, CORS, CSP injection,
security headers) lives in `src/proxy.ts` — Next 16's Node middleware.
OpenNext Cloudflare supports **edge middleware** and treats Next 16 Node
proxy support as experimental (adapter ≥ 1.20.3). Two consequences:

- The full proxy behaviour must be verified header-by-header on a Workers
  preview before any cutover: CSP string equality, HSTS, CORS allowlist
  rejection, 429 + Retry-After shape, auth redirects.
- Fallback if the Node proxy misbehaves: move the security headers to
  `_headers` (static) / route-level middleware, and the rate limit into the
  route handlers (it is already enforced per-route server-side; the proxy
  check is the edge pre-filter). That fallback exists in the architecture but
  is unbuilt work — count it if the experimental support fails.

## Migration plan (after spike green)

1. Spike: `cf:build` green on Linux CI; `wrangler dev` smoke: `/`,
   `/login`, an authenticated page, one API route round trip (App Check +
   Firestore REST), static asset serve.
2. Secrets: `wrangler secret put` for every variable in `DEPLOYMENT.md`'s
   env contract; `check:env-inlining` equivalent verified in the Workers
   build.
3. Firestore `preferRest` under workerd exercised by the full vitest suite
   in emulator mode + the money-path contract tests (REST transport must
   pass the same `runTransaction` regression tests).
4. Staging domain on Workers (`*-staging`), run the Playwright suite against
   it, watch Sentry + the cron watchdog across 48 h.
5. Cutover: DNS move (OPERATIONS §4a procedure), Vercel kept warm for one
   week as the rollback path, then decommission.

## Cost model (the honest arithmetic)

| Item | Vercel | Cloudflare free |
| --- | --- | --- |
| Hosting | Hobby: $0 but non-commercial ToS; Pro: $20/mo | $0, commercial allowed |
| Image optimization | included | Cloudflare Images = paid; custom loader = $0 |
| CPU cap | generous (Pro) | 10 ms/request on free |
| egress | included | free, unlimited |

The migration buys $20/mo at the cost of: the proxy risk above, the SMTP
enforcement, an image-optimization decision, and a real verification cycle
on a payments app. It is a rational trade only once the smoke test proves
the edge behaves identically.

## Related

- `docs/DECISIONS-OPEN.md` — the platform row this decision closes.
- `DEPLOYMENT.md` — env contract to mirror into `wrangler secret put`.
- `docs/OPERATIONS.md` §4a — DNS move procedure.
