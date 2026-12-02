# Runbook: Deploy

Short version. Full detail: [OPERATIONS.md](../OPERATIONS.md).

## Normal deploy

1. Push to `main`. GitHub Actions runs the gates
   (typecheck, lint, tests + coverage floors, build + bundle budgets,
   contract checks, secret scan); Vercel deploys the commit.
2. Watch the run, not the deploy: green CI is the gate.
3. Verify production: `curl -s https://shipin-psi.vercel.app/api/health | jq`
   — expect `status: "healthy"`, Sentry `booted: true`, `dsnFingerprint`
   `d5533633`.

## After a schema-touching deploy

Run the migration dry-run first, then for real — see
[OPERATIONS.md §1](../OPERATIONS.md#1-data-model-versioning-firestore).

## If something is wrong

Roll back now, diagnose later —
[rollback.md](rollback.md). Vercel keeps every build; a rollback is a
promotion, not a rebuild.

## Deploy checklist (schema or money changes)

- [ ] Migration dry-run ran (`scripts/migrations/dry-run-all.ts`)
- [ ] Firestore rules + indexes updated if the data model changed
- [ ] Money-glob and coverage gates green in CI
- [ ] `/api/health` healthy after deploy
