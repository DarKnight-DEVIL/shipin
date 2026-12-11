# Runbook: Rollback

Short version. Full detail: [OPERATIONS.md §3](../OPERATIONS.md#3-rollback).

## Application rollback (fastest, ~1 minute)

```bash
wrangler rollback --name shipin-web          # back to the previous version
wrangler deployments list --name shipin-web  # see what shipped, newest first
wrangler versions list --name shipin-web     # pick an older version
wrangler rollback <version-id> --name shipin-web
```

Verify: `curl -s https://shipin-web.contact-shipin.workers.dev/api/health`
returns HTTP 200, sign-in works, a sandbox payment completes.

During the cutover week Vercel is the second rollback step: point DNS back and
promote the last good Vercel deployment. After that week it is gone.

## Code rollback (when the bad change is also in `main`)

Revert the commit(s) on `main` and push; CI gates the revert the same as any
change. Never force-push `main`.

## Data rollback

Code rollbacks do not undo writes. If bad data was written:

1. Stop the bleeding first (roll the code back, or block the route).
2. Restore into the **emulator only** — see [backups.md](backups.md) for the
   drill, then plan a targeted document-level repair from the snapshot.
   Never restore over production wholesale without an owner decision.

## Related

- [backups.md](backups.md) — snapshots and the restore drill
- [incident.md](incident.md) — if the trigger was a security event
