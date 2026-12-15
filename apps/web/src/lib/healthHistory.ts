/**
 * Health history.
 *
 * Until now both status surfaces could only answer "how is it right now", because
 * nothing durable recorded the answer. This keeps an hourly snapshot in Firestore
 * so the pages can say what the last day actually looked like, and so a short raw
 * log window stops being the only memory of an outage.
 *
 * Two deliberate limits:
 *
 *  - It is a *sample*, not an uptime measurement. One write per hour cannot see a
 *    four-minute outage, and the summary says "N of M checks", never a percentage
 *    — a number like 99.9% would claim a sampling rate this does not have.
 *  - Document ids are the hour bucket (`YYYYMMDDHH`), so a retried or duplicated
 *    cron tick overwrites its own slot instead of inflating the record.
 */

import { adminDb } from "@/lib/firebaseAdmin";

import { readDeploymentSignals } from "./deploymentSignals";

export const HEALTH_HISTORY_COLLECTION = "systemHealthHistory";

/** Pruned by the writer, so the collection stays bounded without a separate job. */
export const HEALTH_HISTORY_RETENTION_DAYS = 30;

/** Hourly buckets: one write per tick, idempotent within the hour. */
export function snapshotDocId(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(
    at.getUTCDate()
  )}${pad(at.getUTCHours())}`;
}

export type HealthSnapshot = {
  /** ISO timestamp of the check. */
  at: string;
  status: "healthy" | "degraded";
  errorsRecent: number;
  cronsDegraded: boolean;
  redisConnected: boolean;
  appCheckEnforced: boolean;
  trackingConfigured: boolean;
};

export type HealthHistorySummary = {
  checks: number;
  degraded: number;
  healthy: number;
  /** Oldest snapshot in the window, ISO, or null when there is no history. */
  since: string | null;
};

export function summariseHistory(
  snapshots: readonly HealthSnapshot[]
): HealthHistorySummary {
  if (snapshots.length === 0) {
    return { checks: 0, degraded: 0, healthy: 0, since: null };
  }

  const sorted = [...snapshots].sort((a, b) => a.at.localeCompare(b.at));
  const degraded = sorted.filter((s) => s.status !== "healthy").length;

  return {
    checks: sorted.length,
    degraded,
    healthy: sorted.length - degraded,
    since: sorted[0].at,
  };
}

/** Build the snapshot from the same signals the health endpoint derives. */
export async function buildHealthSnapshot(
  now: Date = new Date()
): Promise<HealthSnapshot> {
  const signals = await readDeploymentSignals();

  return {
    at: now.toISOString(),
    status: signals.status === "healthy" ? "healthy" : "degraded",
    errorsRecent: signals.errors?.trackedLast10Min ?? 0,
    cronsDegraded: signals.crons?.degraded === true,
    redisConnected: signals.redis?.status === "connected",
    appCheckEnforced: signals.appCheck?.enforced === true,
    trackingConfigured: signals.tracking?.status === "india-post",
  };
}

/**
 * Write this hour's snapshot and drop anything past the retention window.
 *
 * Never throws: a history write must not fail the cron tick that produces it, and
 * the heartbeat is what reports a missing run.
 */
export async function recordHealthSnapshot(
  now: Date = new Date()
): Promise<{ written: boolean; pruned: number; snapshot?: HealthSnapshot }> {
  try {
    const snapshot = await buildHealthSnapshot(now);
    const collection = adminDb.collection(HEALTH_HISTORY_COLLECTION);

    await collection.doc(snapshotDocId(now)).set(snapshot, { merge: true });

    const cutoff = new Date(
      now.getTime() - HEALTH_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000
    );
    const stale = await collection
      .where("at", "<", cutoff.toISOString())
      .limit(200)
      .get();

    if (!stale.empty) {
      const batch = adminDb.batch();
      stale.docs.forEach((doc) => batch.delete(doc.ref));
      await batch.commit();
    }

    return { written: true, pruned: stale.size, snapshot };
  } catch (error) {
    console.error("[health-history] snapshot write failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    return { written: false, pruned: 0 };
  }
}

/** Most recent snapshots, newest first, with the summary the pages render. */
export async function readHealthHistory(hours = 24): Promise<{
  snapshots: HealthSnapshot[];
  summary: HealthHistorySummary;
}> {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

  try {
    const result = await adminDb
      .collection(HEALTH_HISTORY_COLLECTION)
      .where("at", ">=", since)
      .orderBy("at", "desc")
      .limit(hours)
      .get();

    const snapshots = result.docs.map((doc) => doc.data() as HealthSnapshot);
    return { snapshots, summary: summariseHistory(snapshots) };
  } catch (error) {
    console.error("[health-history] read failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    return { snapshots: [], summary: summariseHistory([]) };
  }
}
