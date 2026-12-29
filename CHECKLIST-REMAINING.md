# ShipIN Cloudflare Cutover — Remaining Checklist (as of 2026-12-11)

> **Note**: production now runs on Cloudflare Workers (ADR 0014, deployed 2026-12-29).
> Vercel references describe the retired cutover path.

## ✅ Already Done in Code (committed)

| Item | What was changed | Status |
|---|---|---|
| `worker.ts` wraps OpenNext handler with `@sentry/nextjs/cloudflare` | Sentry per-request client on Workers | ✅ Done |
| `wrangler.jsonc` `main: "./worker.ts"` | Worker entry point | ✅ Done |
| `tsconfig.worker.json` + `@cloudflare/workers-types` devDep | Worker type-checking | ✅ Done |
| `src/types/opennext-worker.d.ts` | Generated module shape | ✅ Done |
| `src/sentryCloudflareOptions.ts` | Reads `SENTRY_DSN`/`SENTRY_ENVIRONMENT`/`SENTRY_RELEASE` from Worker env; `dsnFingerprint` via SHA-256; `cloudflareSentryOptions()` for `withSentry` | ✅ Done |
| `src/lib/sentryEventRedaction.ts` | Shared redaction between Node and Worker configs | ✅ Done |
| `apps/web/.env.local` | `APP_URL`/`NEXT_PUBLIC_APP_URL` set to `https://shipin-web.contact-shipin.workers.dev` | ✅ Done |
| `next.config.ts` `productionBrowserSourceMaps: Boolean(process.env.SENTRY_AUTH_TOKEN?.trim())` | Source maps gated on token | ✅ Done |
| `cf:deploy` workflow (`.github/workflows/cloudflare-deploy.yml`) | - `SENTRY_RELEASE: ${{ github.sha }}` and `NEXT_PUBLIC_SENTRY_RELEASE: ${{ github.sha }}` added to job env<br>- `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` from repo secrets<br>- Sentry CLI action uploads maps and sets release; skipped when token absent<br>- `withSentryConfig` already gates on `SENTRY_AUTH_TOKEN` in `next.config.ts`<br>- Health endpoint already reports `sentry.release`, `sentry.booted`, `sentry.dsnFingerprint`, `sentry.sourceMapsEnabled` | ✅ Done |
| `cf:build` workflow | `opennextjs-cloudflare build` + protobufjs AOT patch; static assets serve | ✅ Done |
| `npm run typecheck` | App + preflight + worker projects pass | ✅ Done |
| `npm run check:workflows` | 24 YAML files valid, 28 script paths resolve | ✅ Done |
| `proxy.ts` security edge | Runs on workerd with `nodejs_compat`; CSP/HSTS/CORS/rate-limit headers served | ✅ Done |
| `images.unoptimized: true` in `next.config.ts` | No `sharp`/no `IMAGES` binding on Workers | ✅ Done |
| Firestore `preferRest` under workerd | `src/lib/firebaseAdmin.ts` detects `isCloudflareWorkers()` | ✅ Done |
| `cf-smoke.mjs` + `cf-entry-smoke.mjs` smoke scripts | Build + workerd boot assertions; entry-smoke checks `sentry.booted`/`dsnFingerprint` | ✅ Done |
| `.github/workflows/cloudflare-smoke.yml` | `smoke` job + `entry-smoke` job (builds + boots with Sentry wrapper) | ✅ Done |
| `.gitignore` entry `.wrangler-entry-smoke.log` | Temporary log for entry smoke | ✅ Done |
| `check:production-env` script | Compares `APP_URL`/`NEXT_PUBLIC_APP_URL` with `SITE_URL_FALLBACK`; loopback exempt | ✅ Done |
| `ALERT_WEBHOOK_URL` repo secret | Discord alert pager configured (2026-12-03) | ✅ Done |
| `E2E staging` at `https://shipin-staging.vercel.app` | Bootstrap workflow keeps it current from secrets; PayPal sandbox, sandbox R2, staging Firebase | ✅ Done |
| Live Worker at `https://shipin-web.contact-shipin.workers.dev` | 29 secrets pushed from `.env.local`; R2 incremental cache; pages render; `/api/health` answers 200 (degraded for tracking placeholder, App Check in log mode) | ✅ Done |

## 👤 Steps Only the Owner Must Complete

| # | Checklist Item (from `docs/CLOUDFLARE-MIGRATION.md`) | Why Only You |
|---|---|---|
| 1 | **App Check enforcement** — Add the Worker host (`shipin-web.contact-shipin.workers.dev`) to the Firebase authorized domains list and the reCAPTCHA Enterprise key's domain allowlist in Google Cloud Console, then set `APP_CHECK_ENFORCEMENT=true` and redeploy. | Requires access to Firebase Console and Google Cloud Console to add domains; the code already gates on the env var and the health endpoint reports `enforced: true` when set. |
| 2 | **Sentry on Workers** — Run `wrangler secret put SENTRY_DSN` (plus optionally `SENTRY_ENVIRONMENT=production` and `SENTRY_RELEASE=<commit-sha>`) in `apps/web`. Then verify `/api/health` reports `sentry.initialized: true` with a non-empty `dsnFingerprint`. | Requires you to obtain a real Sentry DSN for the Cloudflare Worker deployment and add it as a secret in the Cloudflare account. The code is ready; the secret is the only missing piece. |
| 3 | **Cron target** — Repoint the `PRODUCTION_URL` repository secret at the Worker origin (`https://shipin-web.contact-shipin.workers.dev`). Nine GitHub Actions workflows call it and fail loudly when it is unset. | Requires you to update the repository secret `PRODUCTION_URL` in the GitHub repo settings. |
| 4 | **PayPal webhook** — Point the live webhook at the Worker origin. | Requires you to update the PayPal webhook configuration in the PayPal developer dashboard to point at `https://shipin-web.contact-shipin.workers.dev`. |
| 5 | **Mail** — Ensure `RESEND_API_KEY` is set as a repository/worker secret; the `nodemailer` SMTP path cannot run on workerd (raw TCP). The Resend HTTP path is the primary and stays; before cutover, deployment env must guarantee `RESEND_API_KEY` is set and the SMTP fallback is treated as Vercel-only. | Requires you to add the `RESEND_API_KEY` secret and decide on the SMTP fallback policy. |
| 6 | **DNS move** (`docs/OPERATIONS.md` §4a) — Staging on a `-staging` Worker, run Playwright against it, 48 h of green crons, then one week of Vercel kept warm before deletion. | This is the actual DNS switch. Requires you to change the production domain pointing, coordinate the staging deployment, run the full Playwright suite, monitor crons for 48 h, then keep Vercel warm for a week as the rollback path before deleting the Vercel project. |
| 7 | **Firestore upstream fix** — The owner decision (recorded in `docs/DECISIONS-OPEN.md`) is currently recommendation (c): stay on Vercel Pro at $20/mo, unless/until google-gax/lazy gRPC or a Firestore REST data-layer rewrite is funded. The AOT codegen patch (`scripts/cloudflare/patch-protobufjs-codegen.mjs`) is committed and verified on local workerd, but the owner must confirm the production posture. | Requires you to confirm the product's risk appetite: stay on Vercel, wait for upstream, or fund a data-layer rewrite. The migration code is in place either way. |

## 📋 Verification Already Completed

- `npm run typecheck` — passes (app + preflight + worker)
- `npm run check:workflows` — passes (24 YAML, 28 script paths)
- Live health endpoint at both hosts verified:
  - **Worker**: `sentry.initialized: false`, `sentry.release: "local"`, `appCheck.enforced: false`, `tracking: placeholder`
  - **Vercel**: `sentry.initialized: true`, `sentry.release: "1b79e55..."`, `appCheck.enforced: true`
- `npm run check:production-env` — 46/46 env tests pass with the Worker origin in `.env.local`
- `npm run check:r2-cors` — passes when run with the deployment's own origin

## Next Moves for You

1. **Set the Sentry DSN secret** — `wrangler secret put SENTRY_DSN` in `apps/web`, with a real DSN for the Cloudflare Worker deployment. Re-run the deploy workflow and verify `/api/health` reports `sentry.initialized: true` with a non-empty `dsnFingerprint`.

2. **Add Worker host to Firebase App Check** — Google Cloud Console → reCAPTCHA Enterprise key → domain allowlist → add `shipin-web.contact-shipin.workers.dev`. Firebase Console → Authentication → Authorized domains → add the same host. Then set `APP_CHECK_ENFORCEMENT=true` and redeploy.

3. **Update `PRODUCTION_URL` secret** — GitHub repo settings → secrets → add `PRODUCTION_URL=https://shipin-web.contact-shipin.workers.dev`. This fixes all 9 CI workflows that call it.

4. **Set `RESEND_API_KEY`** — Add as a repo secret; decide on SMTP fallback policy (the code already gates `validateProductionRequiredEnv()` to exit 1 when the shared store is missing; `RATE_LIMIT_STORE_OPTIONAL=1` is only for local/CI E2E).

5. **Schedule the DNS move** — Coordinate with `docs/OPERATIONS.md` §4a: staging on a `-staging` Worker, Playwright run, 48 h green crons, one week Vercel warm, then decommission.

6. **Confirm the Firestore posture** — Review `docs/DECISIONS-OPEN.md` and decide: stay on Vercel Pro ($20/mo), wait for upstream (google-gax lazy gRPC / protobufjs non-eval codegen), or fund a Firestore REST data-layer rewrite. The migration code is in place either way; this is a product decision.

When each of the owner steps above is done, the remaining cutover items are all infrastructure/configuration, not code changes. The code, workflows, and smoke gates are ready.
