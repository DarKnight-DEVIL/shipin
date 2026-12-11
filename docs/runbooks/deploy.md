# Runbook: Deploy

Short version. Full detail: [OPERATIONS.md](../OPERATIONS.md).

## Normal deploy

1. Push to `main`. GitHub Actions runs the gates
   (typecheck, lint, tests + coverage floors, build + bundle budgets,
   contract checks, secret scan);
   `.github/workflows/cloudflare-deploy.yml` builds and deploys the commit to
   Cloudflare Workers.
2. Watch the run, not the deploy: green CI is the gate.
3. Verify production:
   `curl -s https://shipin-web.contact-shipin.workers.dev/api/health | jq` —
   expect HTTP 200. `status: "degraded"` is expected while App Check runs in
   log mode and Sentry is off on Workers; the body names each gap.
4. Manual deploy (only when CI is blocked): `npm run cf:deploy` from
   `apps/web`, after `wrangler login`. Say so in the deploy log — an
   undeclared manual deploy is a commit nobody can trace.

## After a schema-touching deploy

Run the migration dry-run first, then for real — see
[OPERATIONS.md §1](../OPERATIONS.md#1-data-model-versioning-firestore).

## If something is wrong

Roll back now, diagnose later —
[rollback.md](rollback.md). Cloudflare keeps every version; a rollback is a
promotion, not a rebuild.

## Deploy checklist (schema or money changes)

- [ ] Migration dry-run ran (`scripts/migrations/dry-run-all.ts`)
- [ ] Firestore rules + indexes updated if the data model changed
- [ ] Money-glob and coverage gates green in CI
- [ ] `/api/health` healthy after deploy
