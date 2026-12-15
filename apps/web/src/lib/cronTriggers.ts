/**
 * Cloudflare Cron Triggers for the scheduled jobs.
 *
 * These jobs used to run from GitHub Actions schedules. GitHub treats `schedule`
 * as best-effort on a low-traffic repository and in practice delivered the
 * "hourly" workflows once every 17-18 hours and the 15-minute watchdog every
 * 5-6 hours, so the heartbeat document in `/api/health` was permanently stale
 * and the probe could not be trusted. Cron Triggers are part of the Worker
 * platform: the schedule is executed by Cloudflare, not queued behind a shared
 * CI runner.
 *
 * The job bodies stay where they are. A trigger runs the Worker's `scheduled`
 * handler (`worker.ts`), which signs a request to the same `/api/admin/...`
 * route GitHub used to call, with the same `CRON_SECRET` HMAC the routes already
 * verify (`@/lib/cronAuth`). No cron logic moves into this module: it is the
 * schedule table, nothing else.
 *
 * WHY JOBS SHARE AN EXPRESSION: the Workers Free plan allows five cron triggers
 * per *account* (`code: 10072`), and there are eight HTTP jobs. An expression
 * therefore maps to a list of routes, run one after another inside that tick.
 * Grouping is by cadence, so a job still runs exactly as often as before; only
 * the minute-within-the-hour stagger between the three hourly sweeps is gone.
 * On Workers Paid the limit is 1000 and each job could have its own expression
 * again — nothing else would change.
 *
 * Two jobs are deliberately absent — `analyticsDrift` and `firestoreBackup` run
 * as Node scripts (`scripts/analytics`, `scripts/backup/firestore-backup.ts`)
 * against credentials a Worker must not hold, so they keep their GitHub
 * schedules.
 *
 * Expressions are UTC, matching both GitHub's cron and Cloudflare's, so the
 * times of day carry over unchanged.
 */

import { type CronJob } from "./cronJobs";

export interface CronTriggerRoute {
  /** Heartbeat key in `CRON_JOBS`; the route records it on success. */
  job: Extract<
    CronJob,
    | "healthSnapshot"
    | "quoteExpiry"
    | "paypalSweep"
    | "notificationOutbox"
    | "errorWatch"
    | "paymentReconcile"
    | "walletInvariants"
    | "retentionPurge"
    | "inspectionObjectSweep"
  >;
  /**
   * Path the Worker calls, including any query string. The HMAC covers path and
   * query, so this must be exactly what the route expects to see.
   */
  path: string;
}

/**
 * Cron expression -> the routes that run on it, in order.
 *
 * `wrangler.jsonc` `triggers.crons` must list exactly these expressions;
 * `cronTriggers.test.ts` fails the build if the two drift apart, if a heartbeat
 * job has no route, or if the count exceeds the free-plan limit — a trigger with
 * no route entry fails silently at 3am.
 */
export const CRON_TRIGGERS: Readonly<
  Record<string, readonly CronTriggerRoute[]>
> = {
  // Every hour. The three sweeps ran at :07, :23 and :43 on GitHub to avoid
  // GitHub's contended minute 0; one Cloudflare tick covers all three.
  "7 * * * *": [
    { job: "quoteExpiry", path: "/api/admin/requests/quotes/expire" },
    {
      job: "notificationOutbox",
      path: "/api/admin/notifications/outbox/drain",
    },
    { job: "paypalSweep", path: "/api/admin/payments/sweep" },
    { job: "healthSnapshot", path: "/api/admin/ops/health-snapshot" },
  ],
  // Four times an hour, keeping GitHub's 9/24/39/54 offset.
  "9,24,39,54 * * * *": [
    { job: "errorWatch", path: "/api/admin/errors/watch" },
  ],
  // Nightly, earliest first: the purge frees objects the sweeps then verify.
  "40 2 * * *": [
    {
      job: "retentionPurge",
      path: "/api/admin/compliance/retention/purge",
    },
  ],
  "10 3 * * *": [
    { job: "paymentReconcile", path: "/api/admin/payments/reconcile" },
    {
      job: "inspectionObjectSweep",
      path: "/api/admin/compliance/inspection-objects/sweep?dryRun=false",
    },
  ],
  "50 3 * * *": [
    { job: "walletInvariants", path: "/api/admin/wallet/invariants" },
  ],
};

/** Every expression listed in `wrangler.jsonc`, in a stable order. */
export const CRON_EXPRESSIONS: readonly string[] = Object.keys(CRON_TRIGGERS);

/** Every route across every expression, for tests and docs. */
export const CRON_ROUTES: readonly CronTriggerRoute[] =
  Object.values(CRON_TRIGGERS).flat();

/**
 * The routes a `scheduled` event should run.
 *
 * Returns an empty array for an expression nobody registered: a trigger added in
 * the dashboard, or a config that drifted, must log and do nothing rather than
 * throw on every tick.
 */
export function dispatchFor(cron: string): readonly CronTriggerRoute[] {
  return CRON_TRIGGERS[cron] ?? [];
}
