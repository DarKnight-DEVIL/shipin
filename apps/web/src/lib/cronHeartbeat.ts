import "server-only";

import { adminDb } from "@/lib/firebaseAdmin";
import { childLogger } from "@/lib/logger";

/**
 * Freshness heartbeats for the scheduled jobs.
 *
 * GitHub schedules are best-effort: a run can be delayed or skipped under load,
 * and nothing retries it. Every job already alerts when it *fails*, but a job
 * that never ran leaves no failure to alert on — a skipped PayPal sweep is
 * money sitting unsettled with a green-looking workflow list.
 *
 * So each cron route records the time it last completed successfully, and
 * `/api/health` reports how old that is. The probe answers `degraded` once a job
 * is older than its expected interval, which makes a *missing* run visible to
 * the same uptime monitor that already watches the endpoint.
 *
 * One document, one field per job: a single read on the health path, no
 * unbounded collection scan, and no new collection to write rules for (`system`
 * is already admin-SDK-only).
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
 */
export const CRON_JOBS = {
  quoteExpiry: { everyMs: 60 * MINUTE, staleAfterMs: 3 * 60 * MINUTE },
  paypalSweep: { everyMs: 60 * MINUTE, staleAfterMs: 3 * 60 * MINUTE },
  notificationOutbox: { everyMs: 60 * MINUTE, staleAfterMs: 3 * 60 * MINUTE },
  paymentReconcile: { everyMs: 24 * 60 * MINUTE, staleAfterMs: 30 * 60 * MINUTE },
  walletInvariants: { everyMs: 24 * 60 * MINUTE, staleAfterMs: 30 * 60 * MINUTE },
  retentionPurge: { everyMs: 24 * 60 * MINUTE, staleAfterMs: 30 * 60 * MINUTE },
} as const;

export type CronJob = keyof typeof CRON_JOBS;

export interface CronFreshness {
  job: CronJob;
  everyMinutes: number;
  /** ISO time of the last successful run, or null if none was ever recorded. */
  lastSuccessAt: string | null;
  ageMinutes: number | null;
  /** Overdue, or never run while heartbeats are already live. */
  stale: boolean;
  neverRun: boolean;
}

export interface CronFreshnessReport {
  jobs: CronFreshness[];
  stale: CronJob[];
  /** True when the heartbeat document could not be read at all. */
  unavailable: boolean;
}

const heartbeatLogger = childLogger({ service: "cron-heartbeat" });

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Record a successful run. Never throws: a heartbeat is observability, and a
 * sweep that did its work must not report failure because the metric did not.
 */
export async function recordCronHeartbeat(
  job: CronJob,
  at: number = Date.now()
): Promise<void> {
  try {
    await adminDb
      .collection(CRON_HEARTBEAT_COLLECTION)
      .doc(CRON_HEARTBEAT_DOC)
      .set({ [job]: at }, { merge: true });
  } catch (error) {
    heartbeatLogger.error("Could not record a cron heartbeat", {
      job,
      error: errorMessage(error),
    });
  }
}

/**
 * Wrap a cron handler so a successful response records the heartbeat.
 *
 * Keyed on the response status, not on "the handler returned": a sweep that
 * finishes with a 5xx has not succeeded, and pretending it did is exactly how a
 * broken job stays invisible.
 */
export function withCronHeartbeat<Args extends unknown[]>(
  job: CronJob,
  handler: (...args: Args) => Promise<Response>
): (...args: Args) => Promise<Response> {
  return async (...args: Args): Promise<Response> => {
    const response = await handler(...args);

    if (response.ok) await recordCronHeartbeat(job);

    return response;
  };
}

/**
 * How old each job's last success is.
 *
 * A job that has never reported only counts as stale once the heartbeat
 * document exists — that is, once any job has reported. Before that, a fresh
 * deployment would read degraded until every job's first scheduled tick, up to
 * a day for the daily ones. After it, a missing field means the job has not run
 * since heartbeats went live, which is the silent failure this is for.
 */
export async function readCronFreshness(
  now: number = Date.now()
): Promise<CronFreshnessReport> {
  let stored: Record<string, unknown>;
  let live: boolean;

  try {
    const snapshot = await adminDb
      .collection(CRON_HEARTBEAT_COLLECTION)
      .doc(CRON_HEARTBEAT_DOC)
      .get();

    live = snapshot.exists;
    stored = live ? ((snapshot.data() ?? {}) as Record<string, unknown>) : {};
  } catch (error) {
    heartbeatLogger.error("Could not read cron heartbeats", {
      error: errorMessage(error),
    });

    return { jobs: [], stale: [], unavailable: true };
  }

  const jobs = (Object.keys(CRON_JOBS) as CronJob[]).map((job) => {
    const { everyMs, staleAfterMs } = CRON_JOBS[job];
    const value = stored[job];
    const lastSuccessAt =
      typeof value === "number" && Number.isFinite(value) ? value : null;
    const neverRun = lastSuccessAt === null;
    const ageMs = lastSuccessAt === null ? null : Math.max(0, now - lastSuccessAt);
    const stale =
      lastSuccessAt === null ? live : (ageMs as number) > staleAfterMs;

    return {
      job,
      everyMinutes: everyMs / MINUTE,
      lastSuccessAt:
        lastSuccessAt === null ? null : new Date(lastSuccessAt).toISOString(),
      ageMinutes:
        ageMs === null ? null : Math.floor(ageMs / MINUTE),
      stale,
      neverRun,
    };
  });

  return {
    jobs,
    stale: jobs.filter((entry) => entry.stale).map((entry) => entry.job),
    unavailable: false,
  };
}
