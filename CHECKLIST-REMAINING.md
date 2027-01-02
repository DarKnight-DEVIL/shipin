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
| 1 | **App Check enforcement** — Done (Set `APP_CHECK_ENFORCEMENT=true` in Wrangler secrets and domain authorized on `ship-in.tech`). | Completed. |
| 2 | **Sentry on Workers** — Done (Set `SENTRY_DSN` in Wrangler secrets). | Completed. |
| 3 | **Cron target** — Done (Cloudflare Workers native Cron Triggers handle execution). | Completed. |
| 4 | **PayPal webhook** — Done. | Configured. |
| 5 | **Mail** — Done (Resend-only migration completed; SMTP retired). | Completed. |
| 6 | **DNS move** (`docs/OPERATIONS.md` §4a) — Done (`ship-in.tech` live and active). | Completed. |
| 7 | **Firestore upstream fix** — Adopted Cloudflare Workers AOT/workerd runtime. | Completed. |

## 📋 Verification Already Completed

- `npm run typecheck` — passes (app + preflight + worker)
- `npm run check:workflows` — passes (24 YAML, 28 script paths)
- Live health endpoint at `ship-in.tech` verified:
  - **Worker**: `sentry.initialized: true`, `appCheck.enforced: true`, `status: "healthy"`
- `npm run check:production-env` — all env tests pass with `ship-in.tech` canonical host
- `npm run check:authorized-domains` — `ship-in.tech` is correctly authorized in Firebase Auth

## 🚀 Post-Migration Status

The move from Vercel to Cloudflare Workers is complete. `ship-in.tech` is the canonical production host, backed by Cloudflare's edge network. The Vercel rollback path is deprecated in favor of native Cloudflare `wrangler rollback`.

1. **Monitor `ship-in.tech`** for one week.
2. **Decommission Vercel project** after the observation period.
3. **Clean up legacy secrets** (SMTP, Vercel-specific tokens).

