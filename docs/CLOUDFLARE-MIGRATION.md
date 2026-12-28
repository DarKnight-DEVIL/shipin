# Cloudflare Workers + Pages migration audit

Status: **Cloudflare Workers is the production host (2026-12-11, ADR 0014)**.
The one structural wall — Firestore cannot load on workerd — is fixed by the
AOT codegen patch (see "The wall is broken" below). This document is the
evidence-based compatibility audit for moving ShipIN from Vercel to
Cloudflare Workers (via `@opennextjs/cloudflare`), decided in the platform
discussion of 2026-12. The repo evidence is concrete; where a behaviour is
assumed it says so.

## Cutover checklist (2026-12-11)

Done in the repository:

- [x] Worker build and local workerd smoke gate green on Linux CI.
- [x] Firestore read/write path on workerd (ADR 0013).
- [x] `@vercel/analytics` and `@vercel/speed-insights` removed — they posted to
  `/_vercel/*` endpoints that do not exist on Workers.
- [x] `DEPLOYMENT_URL` accepted by `src/lib/cors.ts`; `SITE_URL_FALLBACK`
  points at the Worker origin; `apps/web/vercel.json` deleted.
- [x] `.github/workflows/cloudflare-deploy.yml` deploys `main` to Workers.
- [x] Docs, runbooks and the ADR index name Cloudflare as production.

Still open, and each one blocks deleting the Vercel project:

- [ ] **App Check enforcement.** The live Worker reports
  `appCheck.enforced: false`; Vercel reports `true`. Add the Worker host to the
  Firebase authorized domains and the App Check reCAPTCHA allowlist, then set
  `APP_CHECK_ENFORCEMENT=true` and redeploy.
- [ ] **Sentry on Workers.** Done in code: `worker.ts` wraps the OpenNext
  handler with `@sentry/nextjs/cloudflare` (no new package — the adapter ships in
  the installed `@sentry/nextjs`), `wrangler.jsonc` `main` points at it, and the
  redaction/data-collection rules are shared with the Node config in
  `src/lib/sentryEventRedaction.ts`. Owner step: `wrangler secret put SENTRY_DSN`
  (plus `SENTRY_ENVIRONMENT=production`, optional `SENTRY_RELEASE`), then check
  `/api/health` reports `sentry.initialized: true` with a non-empty
  `dsnFingerprint`. Not yet verified on a live Worker.
- [ ] **Cron target.** Repoint the `PRODUCTION_URL` repository secret at the
  Worker origin — 9 workflows call it. They fail loudly when it is unset.
- [ ] **PayPal webhook.** Point the live webhook at the Worker origin.
- [x] **Image optimization.** Decided 2026-12-11: `images.unoptimized: true`.
  Workers has no `sharp` and no `IMAGES` binding, so `/_next/image` was already
  a passthrough; the flag drops the extra request. Every remote image is an
  lh3 avatar or a presigned R2 URL the optimizer could not cache. Revisit with a
  Cloudflare Images custom loader when a custom domain gives us a zone and photo
  traffic is worth paying for transforms.
- [ ] **Mail.** `nodemailer` needs raw TCP, so the Worker must run on Resend
  (`RESEND_API_KEY`).
- [ ] **DNS move** (`docs/OPERATIONS.md` §4a), staging on a `-staging` Worker,
  Playwright run against it, 48 h of green crons, then one week of Vercel kept
  warm before deletion.

`/api/health` on the Worker also reports `degraded` for the India Post tracking
placeholder — that is a missing env value, not a platform issue.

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

3. **`next/image` optimization.** Resolved before cutover:
   `images.unoptimized: true`, because the Worker has no image binding and only
   avatars and presigned R2 URLs use `next/image`. Paid transforms are a later
   decision, not a blocker.

4. **Sentry on Workers.** Resolved in code: `worker.ts` wraps the generated
   OpenNext handler with `@sentry/nextjs/cloudflare`, so server errors get the
   Next.js spans and the same redaction contract as Node. The remaining step is
   the `SENTRY_DSN` secret; without it the Worker reports
   `sentry.initialized: false` and keeps logging, and the Discord alert path is
   unchanged.
5. **`maxDuration` route configs are Vercel-only.** The 14 routes carrying
   `maxDuration` need equivalent wall-clock budgets verified under Workers'
   CPU model. The 10 ms free-plan CPU cap is **per-request compute**, not
   wall-clock: Firestore/PayPal/Redis waits are I/O, not CPU. The pages that
   *compute* — React-PDF invoice generation (`InvoicePDF.tsx`,
   `QuotePanel.tsx`, admin request page) — are the real 10 ms risk on the
   free plan. Measure before relying on them on Workers free; paid Workers
   (5 USD/mo) raises the cap to 30 s CPU if needed.
   **Update 2026-12-18:** the 10 ms cap was hit in production (see
   `docs/postmortems/2026-12-15-worker-cpu-ceiling.md`) and Cloudflare granted
   an account-level limit increase to 1000 ms without a plan change. Measured
   worst invocation since: 647 ms; `/status` 85–393 ms warm, cold start ~450 ms.
   Re-measure with `node scripts/measure-worker-cpu.mjs` before adding a
   compute-heavy route.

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

## The wall is broken (2026-12-11)

The structural blocker is fixed by an **ahead-of-time compilation patch**
for protobufjs's `@protobufjs/codegen`, combined with a **response-body
feeder** for gax's REST call sites.

**How it works:**

1. **Build-time AOT capture** (`scripts/cloudflare/patch-protobufjs-codegen.mjs`):
   runs the exact module-init sequence the worker will run (firebase-admin
   Firestore with `preferRest: true` against a closed local port), captures
   every `(scopeParams, source)` pair protobufjs asks codegen to compile,
   walks every loaded protobuf root and forces `setup()` on every message
   type, and emits the generated functions as REAL source in
   `__shipin-aot.js` (`scripts/cloudflare/emit-protobuf-runtime.mjs`).
   No eval ships in the worker.

2. **Codegen call-site rewrite**: the two `@protobufjs/codegen` finish forms
   (`Function.apply(null, ...)` and `Function(...)()`) are replaced with
   `__shipinCodegen(source, scopeNames, scopeValues)`, which looks the
   source up in the AOT map and falls back to a strict constructor reader
   that throws loudly on unrecognised shapes. A missing AOT entry is a build
   bug, never a silent wrong answer.

3. **Response-body feeder** (`__shipinFeedParser`, `__shipinDecodeBuffer`,
   `__shipinCollectBytes`, `__shipinGunzip` in the same runtime module):
   gax's REST transport (gaxios, `responseType: 'stream'`) delivers gzip
   bodies via Node `PassThrough` streams under workerd's `nodejs_compat`
   layer. The `content-encoding` header is absent. The old approach
   (checking the header, piping through `DecompressionStream`) failed
   because the body is a Node stream, not a Web `ReadableStream`, and
   `stream.pipeline` crashes under workerd when errors propagate
   ("Cannot set property socket of #<IncomingMessage>"). The new feeder
   collects the bytes (Node stream via 'data'/'end', or Web stream via
   `getReader`), gunzips via magic bytes (0x1f 0x8b) using
   `DecompressionStream`, then either writes to gax's `StreamArrayParser`
   (replacing `stream.pipeline`) or returns an ArrayBuffer for the unary
   `response.arrayBuffer()` call site.

**Verification:**
- 4 regression tests (`scripts/cloudflare/patch-protobufjs-codegen.test.ts`):
  every generated method shape captured, AOT-built functions
  behave identically to real codegen, the `__proto__` guard rejects
  unknown shapes, and the shipped patch script compiles.
- Local workerd (`wrangler dev --local`) with real `FIREBASE_ADMIN_*`
  credentials: `/api/tracking/probe-nonexistent-id` returns **404
  "Shipment not found."** — a structured, application-level response
  from live Firestore via REST, proving the read path works end-to-end.
- The Cloudflare build (`npm run cf:build`) patches 8 response-decode
  sites (2 streaming + 2 unary × 2 gax copies) across server and
  middleware bundles, plus 18 codegen call sites.

**The upshot**: the Admin SDK stays intact (`preferRest` + AOT patch), no
data-layer rewrite is needed, and the production deployment can proceed
to Cloudflare Workers free tier.

## Cost model (the honest arithmetic)

| Item | Vercel | Cloudflare free |
| --- | --- | --- |
| Hosting | Hobby: $0 but non-commercial ToS; Pro: $20/mo | $0, commercial allowed |
| Image optimization | included | images unoptimized (free); Cloudflare Images = paid |
| CPU cap | generous (Pro) | 10 ms/request on free (raised to 1000 ms for this account on 2026-12-18 — see postmortem) |
| egress | included | free, unlimited |

The migration buys $20/mo at the cost of: the proxy risk above, the SMTP
enforcement, an image-optimization decision, and a real verification cycle
on a payments app. It is a rational trade only once the smoke test proves
the edge behaves identically.

## Related

- `docs/DECISIONS-OPEN.md` — the platform row this decision closes.
- `DEPLOYMENT.md` — env contract to mirror into `wrangler secret put`.
- `docs/OPERATIONS.md` §4a — DNS move procedure.
