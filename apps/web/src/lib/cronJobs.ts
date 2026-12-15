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
 * `staleAfterMs` is six missed hourly ticks for the hourly jobs and 30 hours
 * for the daily ones, so a normal drift in GitHub's scheduler does not flap
 * the probe. The hourly window was three ticks until the first days of real
 * data showed GitHub's scheduler starving hourly crons by six to ten hours
 * daily; paging on the scheduler's own gaps trained everyone to ignore the
 * watchdog, so the owner raised the window to six hours — a genuinely dead
 * hourly job is now detected twice as late, accepted as the price of an
 * alarm that means something.
 *
 * `firestoreBackup` is written by `scripts/backup/firestore-backup.ts` rather
 * than a route, but it is the same signal from the same document: a skipped
 * nightly snapshot is exactly as invisible as a skipped sweep.
 */
export const CRON_JOBS = {
  /*
   * Hourly history sample, not a maintenance task: the status pages read what it
   * writes, so a missed tick is a hole in the record that nothing backfills.
   */
  healthSnapshot: { everyMs: 60 * MINUTE, staleAfterMs: 6 * 60 * MINUTE },
  quoteExpiry: { everyMs: 60 * MINUTE, staleAfterMs: 6 * 60 * MINUTE },
  paypalSweep: { everyMs: 60 * MINUTE, staleAfterMs: 6 * 60 * MINUTE },
  notificationOutbox: { everyMs: 60 * MINUTE, staleAfterMs: 6 * 60 * MINUTE },
  paymentReconcile: {
    everyMs: 24 * 60 * MINUTE,
    staleAfterMs: 30 * 60 * MINUTE,
  },
  walletInvariants: {
    everyMs: 24 * 60 * MINUTE,
    staleAfterMs: 30 * 60 * MINUTE,
  },
  retentionPurge: { everyMs: 24 * 60 * MINUTE, staleAfterMs: 30 * 60 * MINUTE },
  /*
   * Uploads written to R2 but never recorded on a request have no document to
   * expire them, so this sweep is the only thing that removes them. Missing it
   * silently means the bucket keeps data the policy says it drops.
   */
  inspectionObjectSweep: {
    everyMs: 24 * 60 * MINUTE,
    staleAfterMs: 30 * 60 * MINUTE,
  },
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
  /*
   * The error watch is much faster than the rest: it reads Redis counters and
   * applies thresholds, so a fifteen-minute cadence keeps payment-path 5xx and
   * webhook verification failures inside a twenty-minute worst-case alert
   * latency. One missed tick is not an incident.
   */
  errorWatch: { everyMs: 15 * MINUTE, staleAfterMs: 60 * MINUTE },
} as const;

/*
 * A scheduled workflow is deliberately absent from this table while it does not
 * read production data — `nightly-shuffle.yml` (the local suite, with literal
 * `test` credentials) and `provider-contract-daily.yml` (PayPal sandbox and one
 * R2 `contract/` object). A heartbeat from a job like that would report the
 * system healthy on the strength of a passing test, and would mean granting
 * Firestore write access to stay in it. See docs/OPERATIONS.md -> Scheduled jobs.
 */

/**
 * Scheduled workflows that must never record a heartbeat, and how often each is
 * supposed to run.
 *
 * A skipped run has to be visible, and for these jobs the heartbeat is the wrong
 * instrument: none of them reads production data, so the document would describe
 * nothing, and writing it would mean handing Firestore access to a workflow that
 * deliberately has none. The cron watchdog judges them from the GitHub run
 * history instead — a schedule with no run inside `staleAfterMs` is re-dispatched
 * — which needs no credential beyond the `actions: write` the watchdog already
 * holds.
 *
 * `everyMs` is the nominal cadence and `staleAfterMs` allows one missed tick: two
 * days for a daily job, five for the twice-weekly one, nine for the weekly, and
 * enough slack on the monthly and quarterly ones that a GitHub delay does not
 * page.
 */
export const CI_ONLY_SCHEDULES = {
  "nightly-shuffle.yml": {
    everyMs: 24 * 60 * MINUTE,
    staleAfterMs: 48 * 60 * MINUTE,
  },
  "provider-contract-daily.yml": {
    everyMs: 24 * 60 * MINUTE,
    staleAfterMs: 48 * 60 * MINUTE,
  },
  "dependency-gate.yml": {
    everyMs: 24 * 60 * MINUTE,
    staleAfterMs: 48 * 60 * MINUTE,
  },
  // "synthetic-checkout-cron.yml" is deliberately absent: the workflow is
  // manual-only since the Vercel staging deployment was retired. It would be
  // stale forever here, and the watchdog would re-dispatch it every run against
  // an environment that no longer exists. Add the entry back with its schedule.
  "perf-budget.yml": {
    // Monday and Thursday: the longest gap between two ticks is four days.
    everyMs: 84 * 60 * MINUTE,
    staleAfterMs: 5 * 24 * 60 * MINUTE,
  },
  "weekly-audits.yml": {
    everyMs: 7 * 24 * 60 * MINUTE,
    staleAfterMs: 9 * 24 * 60 * MINUTE,
  },
  "credential-rotation-check.yml": {
    everyMs: 30 * 24 * 60 * MINUTE,
    staleAfterMs: 35 * 24 * 60 * MINUTE,
  },
  "restore-drill.yml": {
    // Quarterly. It holds production credentials but restores into the
    // emulator under a fail-closed guard, so it proves the backups rather than
    // sweeping production data.
    everyMs: 91 * 24 * 60 * MINUTE,
    staleAfterMs: 100 * 24 * 60 * MINUTE,
  },
} as const;

export type CiOnlyWorkflow = keyof typeof CI_ONLY_SCHEDULES;

export type CronJob = keyof typeof CRON_JOBS;
