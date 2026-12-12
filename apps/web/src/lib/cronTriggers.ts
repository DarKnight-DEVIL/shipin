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
 * Two jobs are deliberately absent — `analyticsDrift` and `firestoreBackup` run
 * as Node scripts (`scripts/analytics`, `scripts/backup/firestore-backup.ts`)
 * against credentials a Worker must not hold, so they keep their GitHub
 * schedules.
 *
 * Expressions are UTC, matching both GitHub's cron and Cloudflare's, so the
 * times of day carry over unchanged. Each job gets its own expression: the
 * dispatcher keys off `controller.cron`, and two jobs sharing one expression
 * would be indistinguishable.
 */

import { type CronJob } from "./cronJobs";

export interface CronTriggerRoute {
  /** Heartbeat key in `CRON_JOBS`; the route records it on success. */
  job: Extract<
    CronJob,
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
 * Cron expression -> route. `wrangler.jsonc` `triggers.crons` must list exactly
 * these expressions; `cronTriggers.test.ts` fails if the two drift apart, because
 * a trigger with no entry here fails silently at 3am.
 */
export const CRON_TRIGGERS: Readonly<Record<string, CronTriggerRoute>> = {
  // Hourly, staggered by a few minutes so the jobs do not contend.
  "7 * * * *": {
    job: "quoteExpiry",
    path: "/api/admin/requests/quotes/expire",
  },
  "23 * * * *": {
    job: "notificationOutbox",
    path: "/api/admin/notifications/outbox/drain",
  },
  "43 * * * *": {
    job: "paypalSweep",
    path: "/api/admin/payments/sweep",
  },
  // Four times an hour (GitHub had this at 9,24,39,54; the offset is kept).
  "9,24,39,54 * * * *": {
    job: "errorWatch",
    path: "/api/admin/errors/watch",
  },
  // Nightly, in the order the sweeps depend on each other.
  "40 2 * * *": {
    job: "retentionPurge",
    path: "/api/admin/compliance/retention/purge",
  },
  "10 3 * * *": {
    job: "paymentReconcile",
    path: "/api/admin/payments/reconcile",
  },
  // Moved off 10 3 * * * when this became a Cron Trigger: two jobs cannot share
  // an expression, because the dispatcher only sees the expression.
  "25 3 * * *": {
    job: "inspectionObjectSweep",
    path: "/api/admin/compliance/inspection-objects/sweep?dryRun=false",
  },
  "50 3 * * *": {
    job: "walletInvariants",
    path: "/api/admin/wallet/invariants",
  },
};

/** Every expression listed in `wrangler.jsonc`, in a stable order. */
export const CRON_EXPRESSIONS: readonly string[] = Object.keys(CRON_TRIGGERS);

/**
 * The route a `scheduled` event should run, or `null` for an expression nobody
 * registered. Returning null rather than throwing keeps an added-in-the-dashboard
 * trigger from turning into a Worker exception loop.
 */
export function dispatchFor(cron: string): CronTriggerRoute | null {
  return CRON_TRIGGERS[cron] ?? null;
}
