/**
 * Tests for the cron watchdog's stale-job computation.
 *
 * The thresholds and the staleness rule must match `src/lib/cronHeartbeat.ts`
 * exactly — the health probe and the watchdog must never disagree about which
 * job is overdue. The heartbeat document stores one ms-epoch number per job.
 */

import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import path from "node:path";

import {
  alertScriptPath,
  computeStaleJobs,
  computeStaleSchedules,
} from "./cron-watchdog.mjs";
import { CI_ONLY_SCHEDULES, CRON_JOBS } from "../../src/lib/cronJobs.ts";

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

describe("computeStaleSchedules", () => {
  /** A run per workflow that started half a cadence ago. */
  const allRecent = (now = NOW) =>
    Object.fromEntries(
      Object.entries(CI_ONLY_SCHEDULES).map(([workflow, { everyMs }]) => [
        workflow,
        { createdAt: new Date(now - everyMs / 2).toISOString() },
      ])
    );

  it("flags nothing while every workflow ran inside its window", () => {
    expect(computeStaleSchedules(allRecent(), NOW)).toEqual([]);
  });

  it("flags a workflow that has not run inside its window, with its age", () => {
    const staleAfter = CI_ONLY_SCHEDULES["nightly-shuffle.yml"].staleAfterMs;
    const runs = {
      ...allRecent(),
      "nightly-shuffle.yml": {
        createdAt: new Date(NOW - (staleAfter + 5 * MINUTE)).toISOString(),
      },
    };

    const stale = computeStaleSchedules(runs, NOW);
    expect(stale).toHaveLength(1);
    expect(stale[0].workflow).toBe("nightly-shuffle.yml");
    expect(stale[0].ageMinutes).toBe(
      Math.floor((staleAfter + 5 * MINUTE) / MINUTE)
    );
  });

  it("flags a workflow that has never run", () => {
    const runs = { ...allRecent(), "restore-drill.yml": null };

    const stale = computeStaleSchedules(runs, NOW);
    expect(stale).toHaveLength(1);
    expect(stale[0].workflow).toBe("restore-drill.yml");
    expect(stale[0].ageMinutes).toBeNull();
  });

  it("does not judge a workflow whose history could not be read", () => {
    // `gh` failing is not evidence the schedule starved, and a fifteen-minute
    // loop that pages on a hiccup is worse than one that waits.
    const runs = { ...allRecent(), "perf-budget.yml": undefined };
    expect(computeStaleSchedules(runs, NOW)).toEqual([]);
  });

  it("gives every mapped workflow a real file and a window wider than its cadence", () => {
    const workflowsDir = path.resolve(
      import.meta.dirname,
      "../../../../.github/workflows"
    );
    const files = new Set(readdirSync(workflowsDir));

    for (const [workflow, { everyMs, staleAfterMs }] of Object.entries(
      CI_ONLY_SCHEDULES
    )) {
      // A rename would otherwise leave the watchdog asking about a file that no
      // longer exists, reading the same "never ran" every cycle.
      expect(files.has(workflow), `${workflow} does not exist`).toBe(true);
      expect(staleAfterMs).toBeGreaterThan(everyMs);
    }
  });

  it("finds the alert script it shells out to", () => {
    // It was resolved three levels up, which lands in apps/scripts/ where nothing
    // lives: every alert this watchdog raised failed inside a best-effort catch,
    // so a recovery was reported to the log and to nobody else.
    const script = alertScriptPath();

    expect(script.endsWith(path.join("scripts", "cron-alert.mjs"))).toBe(true);
    expect(readdirSync(path.dirname(script))).toContain("cron-alert.mjs");
  });

  it("keeps heartbeat jobs and workflow-only schedules disjoint", () => {
    // A workflow in both tables would be judged twice and dispatched twice.
    const heartbeatWorkflows = Object.values({
      quoteExpiry: "expire-quotes-cron.yml",
      paypalSweep: "paypal-sweep-cron.yml",
      notificationOutbox: "notification-outbox-cron.yml",
      paymentReconcile: "paypal-reconcile-cron.yml",
      walletInvariants: "wallet-invariants-cron.yml",
      retentionPurge: "retention-purge.yml",
      firestoreBackup: "firestore-backup.yml",
      analyticsDrift: "analytics-drift-cron.yml",
    });

    expect(Object.keys(CRON_JOBS)).toHaveLength(heartbeatWorkflows.length);
    for (const workflow of Object.keys(CI_ONLY_SCHEDULES)) {
      expect(heartbeatWorkflows).not.toContain(workflow);
    }
  });
});
