/**
 * Tests for the cron watchdog's stale-job computation.
 *
 * The thresholds and the staleness rule must match `src/lib/cronHeartbeat.ts`
 * exactly — the health probe and the watchdog must never disagree about which
 * job is overdue. The heartbeat document stores one ms-epoch number per job.
 */

import { describe, it, expect } from "vitest";

import { computeStaleJobs } from "./cron-watchdog.mjs";
import { CRON_JOBS } from "../../apps/web/src/lib/cronJobs.ts";

const NOW = Date.parse("2026-12-03T07:00:00Z");
const MINUTE = 60_000;

/** A heartbeat document where every job reported half an interval ago. */
function allFresh(now = NOW) {
  return Object.fromEntries(
    Object.entries(CRON_JOBS).map(([job, { everyMs }]) => [
      job,
      now - everyMs / 2,
    ])
  );
}

describe("computeStaleJobs", () => {
  it("flags nothing when every job reported within its window", () => {
    expect(computeStaleJobs(allFresh(), NOW)).toEqual([]);
  });

  it("flags a job past its staleAfterMs window with its age", () => {
    const hourlyStaleAfter = CRON_JOBS.quoteExpiry.staleAfterMs;
    const heartbeats = {
      ...allFresh(),
      quoteExpiry: NOW - (hourlyStaleAfter + 5 * MINUTE),
    };
    const stale = computeStaleJobs(heartbeats, NOW);
    expect(stale).toHaveLength(1);
    expect(stale[0].job).toBe("quoteExpiry");
    expect(stale[0].ageMinutes).toBe(
      Math.floor((hourlyStaleAfter + 5 * MINUTE) / MINUTE)
    );
  });

  it("uses three hours for hourly jobs and thirty hours for daily ones", () => {
    const heartbeats = {
      ...allFresh(),
      // 4h old: stale for an hourly job, irrelevant for a daily one.
      quoteExpiry: NOW - 4 * 60 * MINUTE,
      paymentReconcile: NOW - 4 * 60 * MINUTE,
    };
    const stale = computeStaleJobs(heartbeats, NOW);
    expect(stale.map((entry) => entry.job)).toEqual(["quoteExpiry"]);
  });

  it("treats a job with no heartbeat field as stale once the document exists", () => {
    const heartbeats = allFresh();
    delete heartbeats.paypalSweep; // never reported
    const stale = computeStaleJobs(heartbeats, NOW);
    expect(stale.map((entry) => entry.job)).toContain("paypalSweep");
    expect(
      stale.find((entry) => entry.job === "paypalSweep")?.ageMinutes
    ).toBeNull();
  });

  it("ignores a job exactly at its threshold (strictly greater is stale)", () => {
    const heartbeats = {
      ...allFresh(),
      quoteExpiry: NOW - CRON_JOBS.quoteExpiry.staleAfterMs,
    };
    expect(computeStaleJobs(heartbeats, NOW)).toEqual([]);
  });

  it("ignores non-numeric heartbeat values rather than crashing", () => {
    const stale = computeStaleJobs(
      { ...allFresh(), quoteExpiry: "not-a-number" },
      NOW
    );
    expect(stale.map((entry) => entry.job)).toContain("quoteExpiry");
  });
});
