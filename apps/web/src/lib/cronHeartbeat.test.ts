/**
 * Cron freshness heartbeats.
 *
 * The point of this module is the difference between "the job failed" (its
 * workflow goes red) and "the job never ran" (nothing says anything). These
 * cases pin the second one: a stale timestamp must be reported, a missing one
 * must only be stale once heartbeats are actually in use, and a heartbeat must
 * never be able to fail the job it describes.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  stored: undefined as Record<string, unknown> | undefined,
  failRead: false,
  failWrite: false,
  writes: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: () => ({
      doc: () => ({
        get: async () => {
          if (mocks.failRead) throw new Error("read unavailable");
          return {
            exists: mocks.stored !== undefined,
            data: () => mocks.stored,
          };
        },
        set: async (value: Record<string, unknown>) => {
          if (mocks.failWrite) throw new Error("write unavailable");
          mocks.writes.push(value);
        },
      }),
    }),
  },
}));

import {
  CRON_JOBS,
  CRON_HEARTBEAT_COLLECTION,
  CRON_HEARTBEAT_DOC,
  readCronFreshness,
  recordCronHeartbeat,
  withCronHeartbeat,
} from "./cronHeartbeat";

const NOW = 1_700_000_000_000;
const MINUTE = 60 * 1000;

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * A live heartbeat document where every job reported recently, so a case can
 * vary the one job it is about without the other five reading as never-run.
 */
const freshAll = (overrides: Record<string, number> = {}) => {
  mocks.stored = Object.fromEntries(
    Object.keys(CRON_JOBS).map((job) => [job, NOW - 5 * MINUTE])
  );
  Object.assign(mocks.stored, overrides);
};

beforeEach(() => {
  mocks.stored = undefined;
  mocks.failRead = false;
  mocks.failWrite = false;
  mocks.writes = [];
});

describe("recordCronHeartbeat", () => {
  it("merges one field per job into the shared document", async () => {
    await recordCronHeartbeat("quoteExpiry", NOW);

    expect(CRON_HEARTBEAT_COLLECTION).toBe("system");
    expect(CRON_HEARTBEAT_DOC).toBe("cronHeartbeats");
    expect(mocks.writes).toEqual([{ quoteExpiry: NOW }]);
  });

  it("never throws when the write fails", async () => {
    mocks.failWrite = true;

    // A sweep that did its work must not fail because its metric did not.
    await expect(
      recordCronHeartbeat("quoteExpiry", NOW)
    ).resolves.toBeUndefined();
  });
});

describe("withCronHeartbeat", () => {
  it("records a run that answered 2xx", async () => {
    const handler = vi.fn(
      async (_request: Request) => new Response("{}", { status: 200 })
    );

    const response = await withCronHeartbeat(
      "paypalSweep",
      handler
    )(new Request("http://localhost/x"));

    expect(response.status).toBe(200);
    expect(mocks.writes).toEqual([{ paypalSweep: expect.any(Number) }]);
  });

  it("does not record a run that answered a failure", async () => {
    const handler = vi.fn(
      async (_request: Request) => new Response("{}", { status: 503 })
    );

    await withCronHeartbeat(
      "notificationOutbox",
      handler
    )(new Request("http://localhost/x"));

    // A run that ends with a queued backlog has not succeeded; recording it
    // would make a stuck job look fresh forever.
    expect(mocks.writes).toEqual([]);
  });

  it("returns the handler's response untouched", async () => {
    const handler = vi.fn(
      async (_request: Request) => new Response("body", { status: 418 })
    );

    const response = await withCronHeartbeat(
      "quoteExpiry",
      handler
    )(new Request("http://localhost/x"));

    expect(await response.text()).toBe("body");
    expect(response.status).toBe(418);
  });
});

describe("readCronFreshness", () => {
  it("reports a recent run as fresh", async () => {
    freshAll({ quoteExpiry: NOW - 10 * MINUTE });

    const report = await readCronFreshness(NOW);

    expect(report.unavailable).toBe(false);
    expect(report.stale).toEqual([]);
    expect(report.jobs.find((job) => job.job === "quoteExpiry")).toEqual({
      job: "quoteExpiry",
      everyMinutes: 60,
      lastSuccessAt: iso(NOW - 10 * MINUTE),
      ageMinutes: 10,
      stale: false,
      neverRun: false,
    });
  });

  it("reports a skipped run as stale once it passes the interval", async () => {
    // Six hourly ticks missed - the window the owner set after GitHub's
    // scheduler proved to starve hourly crons for six to ten hours a day.
    freshAll({ paypalSweep: NOW - 6 * 60 * MINUTE - 1 });

    const report = await readCronFreshness(NOW);

    expect(report.stale).toEqual(["paypalSweep"]);
    expect(
      report.jobs.find((job) => job.job === "paypalSweep")?.ageMinutes
    ).toBe(360);
  });

  it("does not treat never-run jobs as stale before heartbeats are live", async () => {
    const report = await readCronFreshness(NOW);

    // Nothing has ever reported: a fresh deployment would otherwise read
    // degraded until every job's first tick, a day for the daily ones.
    expect(report.jobs).toHaveLength(Object.keys(CRON_JOBS).length);
    expect(report.jobs.every((job) => job.neverRun)).toBe(true);
    expect(report.stale).toEqual([]);
  });

  it("treats a job missing from a live document as stale", async () => {
    mocks.stored = { quoteExpiry: NOW - 5 * MINUTE };

    const report = await readCronFreshness(NOW);

    // Heartbeats are in use, so a job with no field has not run since they
    // started — the silent case this exists to surface.
    expect(report.stale).toContain("retentionPurge");
    expect(report.stale).not.toContain("quoteExpiry");
  });

  it("clamps a future timestamp instead of reporting negative age", async () => {
    freshAll({ quoteExpiry: NOW + 5 * MINUTE });

    const report = await readCronFreshness(NOW);

    expect(
      report.jobs.find((job) => job.job === "quoteExpiry")?.ageMinutes
    ).toBe(0);
    expect(report.stale).toEqual([]);
  });

  it("reports an unreadable document as unavailable", async () => {
    mocks.failRead = true;

    await expect(readCronFreshness(NOW)).resolves.toEqual({
      jobs: [],
      stale: [],
      unavailable: true,
    });
  });
});
