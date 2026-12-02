# Runbook: Rollback

Short version. Full detail: [OPERATIONS.md §3](../OPERATIONS.md#3-rollback).

## Application rollback (fastest, ~1 minute)

```bash
vercel rollback                     # promote the previous production deployment
vercel ls shipin                    # or pick a specific deployment
vercel promote <deployment-url>     # promote an older one explicitly
```

Verify: `curl -s https://shipin-psi.vercel.app/api/health` returns
`status: "healthy"`, sign-in works, a sandbox payment completes.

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
