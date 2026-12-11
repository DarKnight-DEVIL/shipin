# 0013 — Production on Cloudflare Workers via AOT codegen patch + response feeder

**Status:** Accepted
**Date:** 2026-12-11

## Context

ShipIN has run on Vercel since inception. The operator wanted to exit Vercel
(Hobby: non-commercial ToS; Pro: $20/mo) in favor of a free, commercial-
allowed host. Cloudflare Workers free tier was the preferred target: anycast
edge, zero cost, commercial use allowed. The repo was already portable:
`next.config.ts` emits standalone output when `VERCEL` is unset, cron
workflows call `PRODUCTION_URL` (host-agnostic by design).

A migration spike was executed on 2026-12-10. The OpenNext build succeeded,
pages rendered from the edge, the CI smoke gate (5 green boots on Linux)
passed — but one structural blocker stopped the cutover: **Firestore cannot
load on workerd**. The chain `@google-cloud/firestore → google-gax` (eager
top-level `require` of `@grpc/proto-loader`) `→ protobufjs/ext/descriptor →
Root.fromJSON → resolveAll → @protobufjs/codegen` builds protobuf
constructors with `Function.apply` — code generation workerd forbids at
request time, and OpenNext evaluates externals per-request so the
startup-eval window never applies. The 2026-12-10 decision (recorded in
`docs/DECISIONS-OPEN.md`, ADR 0011) was to stay on Vercel Pro and keep the
Workers deployment as a POC.

## Decision

Move production to Cloudflare Workers free tier by fixing the Firestore
blocker locally, rather than waiting for upstream or rewriting the data
layer.

**The fix has two parts:**

1. **AOT codegen patch** (`scripts/cloudflare/patch-protobufjs-codegen.mjs`
   + `emit-protobuf-runtime.mjs`): at build time, run the exact module-init
   sequence the worker will run (firebase-admin Firestore with
   `preferRest: true` against a closed local port), capture every
   `(scopeParams, source)` pair protobufjs asks codegen to compile, walk
   every loaded protobuf root and force `setup()` on every message type,
   emit the generated functions as REAL source in `__shipin-aot.js`
   (anchored to `globalThis.__shipinProtobufAot`). At runtime the two
   `codegen` finish forms are rewritten to `__shipinCodegen`, which looks
   the source up in the AOT map. A missing entry throws loudly. No eval
   ships.

2. **Response-body feeder** (`__shipinFeedParser`, `__shipinDecodeBuffer`,
   `__shipinCollectBytes`, `__shipinGunzip` in the same runtime module):
   gax's REST transport (gaxios, `responseType: 'stream'`) delivers gzip-
   compressed bodies via Node `PassThrough` streams under workerd's
   `nodejs_compat` layer. The `content-encoding` header is absent. The
   original header-based approach failed because the body is a Node stream
   (not a Web `ReadableStream`) and `stream.pipeline` crashes under workerd
   when errors propagate ("Cannot set property socket of
   #<IncomingMessage>"). The new feeder collects bytes (Node stream via
   'data'/'end', Web stream via `getReader`), gunzips via magic bytes
   (0x1f 0x8b) using `DecompressionStream`, then either writes to gax's
   `StreamArrayParser` (replacing `stream.pipeline`) or returns an
   ArrayBuffer for the unary `response.arrayBuffer()` call site.

**Verification evidence:**

- 4 regression tests (`scripts/cloudflare/patch-protobufjs-codegen.test.ts`):
  every generated method shape captured, AOT-built functions behave
  identically to real codegen, the `__proto__` guard rejects unknown shapes
  loudly, the shipped patch script compiles and exposes its entry points.
- Local workerd (`wrangler dev --local`) with real `FIREBASE_ADMIN_*`
  credentials: `/api/tracking/probe-nonexistent-id` returns **404
  "Shipment not found."** — a structured, application-level response from
  live Firestore via REST, proving the read path works end-to-end.
- The Cloudflare build patches 8 response-decode sites (2 streaming + 2
  unary × 2 gax copies) across server and middleware bundles, plus 18
  codegen call sites. The build fails if any site remains unpatched
  (completeness check).

**Consequences:**

- The Admin SDK stays intact (`preferRest` + AOT patch); no data-layer
  rewrite is needed.
- Production deployment can proceed to Cloudflare Workers free tier.
- The AOT patch is our code to maintain; bundler shape drift fails the
  build loudly (completeness check).
- The `cloudflare-upstream-watch.yml` workflow becomes informational — the
  re-open condition was met locally.
- Vercel is kept warm for one week after DNS move as the rollback path
  (per `docs/OPERATIONS.md` §4a).
- Image optimization decision still pending (custom loader or Cloudflare
  Images); SMTP enforcement on Workers still required.

Owner sign-off: ✅ 2026-12-11.

## Related

- `docs/CLOUDFLARE-MIGRATION.md` — the "The wall is broken" section
- `docs/DECISIONS-OPEN.md` — platform decision row (2026-12-11)
- `docs/adr/0011-vercel-exit-cloudflare-ruled-out-oracle-path.md` — original decision
- `scripts/cloudflare/patch-protobufjs-codegen.mjs` — the patch script
- `scripts/cloudflare/emit-protobuf-runtime.mjs` — the runtime helper
- `scripts/cloudflare/patch-protobufjs-codegen.test.ts` — regression tests