/**
 * The scheduled jobs and where each records its last successful run.
 *
 * Dependency-free on purpose. `/api/health` reads the heartbeats through
 * `@/lib/cronHeartbeat`, but the Firestore backup runs under plain Node — no
 * `@/` alias, no bundler — and imports this module to write the same field. If
 * the job table lived next to the reader, the script would have to pull
 * `server-only` and the Admin SDK in just to learn a field name.
 */

export const CRON_HEARTBEAT_COLLECTION = "system";
export const CRON_HEARTBEAT_DOC = "cronHeartbeats";

const MINUTE = 60 * 1000;

/**
 * How often each job should run, and how late is late.
 *
 * `staleAfterMs` is three missed hourly ticks for the hourly jobs, so one
 * delayed run is not an incident, and 30 hours for the daily ones, so a normal
 * drift in GitHub's scheduler does not flap the probe.
 *
 * `firestoreBackup` is written by `scripts/backup/firestore-backup.ts` rather
 * than a route, but it is the same signal from the same document: a skipped
 * nightly snapshot is exactly as invisible as a skipped sweep.
 */
export const CRON_JOBS = {
  quoteExpiry: { everyMs: 60 * MINUTE, staleAfterMs: 3 * 60 * MINUTE },
  paypalSweep: { everyMs: 60 * MINUTE, staleAfterMs: 3 * 60 * MINUTE },
  notificationOutbox: { everyMs: 60 * MINUTE, staleAfterMs: 3 * 60 * MINUTE },
  paymentReconcile: {
    everyMs: 24 * 60 * MINUTE,
    staleAfterMs: 30 * 60 * MINUTE,
  },
  walletInvariants: {
    everyMs: 24 * 60 * MINUTE,
    staleAfterMs: 30 * 60 * MINUTE,
  },
  retentionPurge: { everyMs: 24 * 60 * MINUTE, staleAfterMs: 30 * 60 * MINUTE },
  firestoreBackup: {
    everyMs: 24 * 60 * MINUTE,
    staleAfterMs: 30 * 60 * MINUTE,
  },
  /*
   * The analytics counter check is a scheduled *verifier*: no route of its own,
   * no writes, so the command that runs it records this heartbeat itself (see
   * `scripts/migrations/migration-runner.ts --heartbeat`). Without it a skipped
   * run is invisible, and a check that never ran reads exactly like a check that
   * found nothing.
   */
  analyticsDrift: {
    everyMs: 24 * 60 * MINUTE,
    staleAfterMs: 30 * 60 * MINUTE,
  },
} as const;

/*
 * A scheduled workflow is deliberately absent from this table while it does not
 * read production data — `nightly-shuffle.yml` (the local suite, with literal
 * `test` credentials) and `provider-contract-daily.yml` (PayPal sandbox and one
 * R2 `contract/` object). A heartbeat from a job like that would report the
 * system healthy on the strength of a passing test, and would mean granting
 * Firestore write access to stay in it. See docs/OPERATIONS.md -> Scheduled jobs.
 */

export type CronJob = keyof typeof CRON_JOBS;
