# 0014 — Cloudflare Workers is the production host

**Status:** Accepted
**Date:** 2026-12-11

## Context

ADR 0013 fixed the one blocker that kept production on Vercel (Firestore could
not load on workerd) with the AOT codegen patch and the response-body feeder.
The Worker at `https://shipin-web.contact-shipin.workers.dev` then served the
app, and `/api/health` answered from the edge with Redis, the alert webhook and
the rate-limit store all connected.

The operator wants off Vercel: Hobby forbids commercial use, Pro costs $20/mo,
and the Data Processing Addendum only attaches to paid plans. Cloudflare's free
tier allows commercial use.

## Decision

Cloudflare Workers, built with `@opennextjs/cloudflare`, is the production
host. Vercel is kept only as the rollback path until the cutover week ends; the
repository no longer treats it as the deploy target.

Repo-side effects:

- `@vercel/analytics` and `@vercel/speed-insights` are removed. They posted to
  `/_vercel/*` endpoints that do not exist on Workers — dead requests with no
  data behind them.
- `src/lib/cors.ts` accepts `DEPLOYMENT_URL`. Vercel injected its own host
  variables; Cloudflare injects none, so the worker names its own origin.
- `SITE_URL_FALLBACK` (`@shipin/config`) points at the Worker host, so a build
  without `NEXT_PUBLIC_APP_URL` does not emit canonicals and a sitemap on a
  host that is about to be deleted.
- `apps/web/vercel.json` is deleted.
- `.github/workflows/cloudflare-deploy.yml` deploys `main` to Workers. Deploys
  were manual `wrangler deploy` runs before this; a host with no pipeline is
  not a migration.
- Cron workflows already call `secrets.PRODUCTION_URL`, so they follow the
  host without a code change. Repointing that secret is an owner action.

`next.config.ts` still drops standalone output when `VERCEL` is set. That
conditional stays for the rollback week: emitting standalone output to Vercel
crashed on a runtime `require()` of jose's ESM entry (see the file's comment).

## Known gaps at acceptance

These do not block a code deploy. They block deleting the Vercel project.

| Gap | Evidence | Fix |
| --- | --- | --- |
| App Check not enforced on Workers | `/api/health` on the Worker: `appCheck.enforced: false`; on Vercel: `true` | Add the Worker host to Firebase authorized domains + App Check, then set `APP_CHECK_ENFORCEMENT=true` |
| Sentry does not boot on Workers | `/api/health`: `sentry.booted: false`, empty `dsnFingerprint` | Resolved in code: `worker.ts` wraps the OpenNext handler with `@sentry/nextjs/cloudflare`, sharing the redaction in `src/lib/sentryEventRedaction.ts`. Owner step: set the `SENTRY_DSN` secret |
| `next/image` optimization | OpenNext needs Cloudflare Images (paid) or a loader | Decided: `images.unoptimized: true` (free, no binding). A Cloudflare Images loader can come after the domain move |
| SMTP fallback | `nodemailer` needs raw TCP | Workers must run on Resend (`RESEND_API_KEY`) |
| Crons still point at Vercel | `PRODUCTION_URL` repository secret | Repoint to the Worker origin |
| PayPal webhook URL | Configured in the PayPal dashboard | Repoint after DNS move |

## Consequences

- One vendor leaves the stack; egress and hosting cost go to zero.
- The AOT patch is now load-bearing for production reads and writes, not a
  proof-of-concept. `cloudflare-upstream-watch.yml` stays as the signal for
  dropping it when upstream fixes protobufjs.
- The CPU cap on the free plan is 10 ms per request. The React-PDF invoice
  routes are the ones that compute; measure them before relying on free tier.
- Rollback is a DNS move back plus `vercel promote`, valid for one week.

## Related

- `docs/CLOUDFLARE-MIGRATION.md` — the audit and the cutover checklist
- `docs/adr/0013-production-cloudflare-workers-aot-firestore.md`
- `DEPLOYMENT.md` — env contract and the Cloudflare deploy path
