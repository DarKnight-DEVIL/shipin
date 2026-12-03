# Runbook: Backups and restore drill

Short version. Full detail: [OPERATIONS.md §2](../OPERATIONS.md#2-backups-and-disaster-recovery).

## What exists

| Asset | Mechanism | Retention |
|---|---|---|
| Firestore | Nightly JSON snapshot → R2 (`firestore-backup.yml`) | 30 days |
| Point-in-time recovery | Firestore PITR | 7 days |
| R2 objects | R2 versioning / lifecycle | per bucket config |
| Upstash Redis | **none by design** — ephemeral counters | — |

PayPal is the source of truth for captured payments; Firestore mirrors it.

## Verify a snapshot exists (30 seconds)

```bash
npm run backup:firestore -- --dry-run     # path reachable, credentials valid
```

Or list the bucket — keys look like `backups/2026-12-01T19-55-04Z.json.gz`.

## The restore drill (must be exercised, not assumed)

The restore script refuses to write anywhere but the Firestore emulator, so
the drill is safe to run any time:

```bash
FIREBASE_ADMIN_PROJECT_ID=shipin-e2e \
npx --yes firebase-tools@15.36.0 --config ../../firebase.json \
  emulators:exec --only firestore --project shipin-e2e \
  "node --experimental-strip-types --env-file-if-exists=.env.local \
   scripts/backup/firestore-restore.ts --from <backup-key>"
```

The `FIREBASE_ADMIN_PROJECT_ID=shipin-e2e` override matters: the restore
script refuses to run when the project id looks like production
(`shipin-9576a`) — a fail-closed guard that stops a drill from writing to the
live database. The emulator's `--project shipin-e2e` alone does not change
what the Admin SDK sees, so the env var must be set explicitly.

A passing drill prints `restored N/N document(s) ... 0 failure(s)`.

**Drill log (exercised):**

- 2026-12-01 — restored `backups/2026-12-01T19-55-04Z.json.gz` (the newest
  snapshot in the bucket) into the emulator: **restored 124/124 document(s),
  0 failure(s)**. First attempt was refused by the script's own guard
  (production project id in `.env.local`); the documented override above is
  what makes it pass.
- 2026-11-28 — 121/121 documents, 0 failures (OPERATIONS.md §2).
- Re-run this drill: after any change to the backup or restore scripts, and
  at least quarterly. The cadence is enforced by the calendar since
  2026-12-03: `restore-drill.yml` runs the drill (newest snapshot into the
  emulator, Discord green/red) on the 5th of January, April, July and
  October.

## Real restore (production)

Never run against production without an owner decision — see
[rollback.md](rollback.md) §Data rollback. Prefer a targeted document-level
repair from a snapshot over a wholesale overwrite.
