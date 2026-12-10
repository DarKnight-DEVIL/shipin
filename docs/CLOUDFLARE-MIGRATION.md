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

## Solved — the two 500s (2026-12-10)

The CI smoke passes **5/5 boots green** (build, boot, static assets,
prerendered pages, API — per-contract tallies all 5/5). There were two
independent root causes, and the hunt's intermediate "flakiness" was an
artefact of testing different code states through one opaque symptom:

1. **Everywhere: the smoke's dummy Redis URL.** The rate limiter's
   `isValidRedisUrl` requires the hostname to match `*.upstash.io`; the
   original dummy failed the shape check, `getRedis()` returned null, and
   the proxy's `auth-entry` limiter hard-failed every dynamic request in
   production mode — the 200 (static assets, no limiter) / 500 (every
   route, limiter) split. Found by running the same build under plain Node
   with the same env, where Node printed the stack workerd hid.

2. **CI-only: missing NEXT_PUBLIC_* at SSR runtime.** `validateClientEnv`
   deliberately lets missing client vars through the build ("prerendering
   evaluates client components in a bare build environment. Fail fast
   whenever the app actually runs instead"). A CI runner has no `.env.local`,
   so in the worker every page importing `clientEnv` threw
   `Missing required environment variable` — a fast 500 with static assets
   still serving. Local runs were immune: `.env.local` exists, and both
   `next start` and `wrangler dev` read it. This is why the failure never
   reached `onRequestError` and why the "flakiness" tracked which code state
   a run actually checked out.

3. **Operational: orphaned workerd on Linux.** `wrangler.kill()` does not
   take down the workerd child; one surviving runtime held the port and
   later runs silently skipped booting ("port free: 0/4"). The smoke now
   pkills by command line on POSIX (as it already did on Windows) and waits
   for the port to free between boots.

What the hunt bought beyond the fix: three platform changes (failBoot's
`process.exit`, the Sentry Node SDK gate, Firestore `preferRest`), a clean
proxy ruling, and `onRequestError` logging the raw stack before the Sentry
hand-off so no SSR error is silent again on any runtime.

The gate is blocking: the smoke runs 5 boots per CI invocation and fails on
any non-green boot.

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

## LIVE deployment results (2026-12-10) and the Firestore verdict

A real deployment is live at `https://shipin-web.contact-shipin.workers.dev`
(free tier): 29 secrets pushed from `.env.local` (staging overrides:
`APP_URL`/`APP_ALLOWED_ORIGINS` on the workers.dev host, App Check in `log`
mode until Firebase's authorized-domains list covers it), an R2-backed
incremental cache (`shipin-opennext-cache` bucket), and the pages render —
`/login` and `/` return 200 in ~400ms from the edge.

**The blocker: Firestore cannot load on workerd.** The chain
`@google-cloud/firestore → google-gax` (eager top-level `require` of
`@grpc/proto-loader`, still in v6.18.0) `→ protobufjs/ext/descriptor →
Root.fromJSON → resolveAll → @protobufjs/codegen` builds protobuf
constructors with `Function.apply` — code generation workerd forbids at
request time, and OpenNext evaluates externals per-request, so the
startup-eval window never applies (a `register()`-time preload import was
verified to run in a different module context and does not help).

Mitigations attempted and their honest results:

- Patching `@protobufjs/codegen` to no-op on codegen failure
  (`scripts/cloudflare/patch-protobufjs-codegen.mjs`, idempotent, patches
  all four bundled copies, fails loudly when shapes change): module load
  survives, but protobufjs's own descriptor building needs the generated
  constructors — Firestore then fails with `RangeError`. Net: health
  returns 200 (degraded, internally caught) instead of hard-crashing.
  Kept as a guard, not a fix.
- Startup-window preload in `instrumentation.register()`: does not help
  (different module context).
- Dependency upgrades: google-gax 6.18.0 still eagerly requires grpc;
  @google-cloud/firestore 9.4.1 is current.

**Verdict (owner decision, recorded in `docs/DECISIONS-OPEN.md`):**
(a) wait for upstream — google-gax lazy gRPC or protobufjs non-eval codegen
would unblock this with zero local work; (b) fund a Firestore REST
data-layer rewrite — a real project, not a patch; (c) stay on Vercel Pro
at $20/mo. **Recommendation: (c) for a live payments app.** The migration
proved the runtime, the edge and the build work at $0; but a working
Firestore data layer is the product itself, and the residual saving does
not justify a data-layer rewrite.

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
