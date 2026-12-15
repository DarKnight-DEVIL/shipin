import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  signals: vi.fn(),
  docSet: vi.fn(),
  batchDelete: vi.fn(),
  batchCommit: vi.fn(),
  whereGet: vi.fn(),
  orderLimitGet: vi.fn(),
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: () => ({
      doc: () => {
        void 0;
        return { set: mocks.docSet };
      },
      where: () => ({
        limit: () => ({ get: mocks.whereGet }),
        orderBy: () => ({ limit: () => ({ get: mocks.orderLimitGet }) }),
      }),
    }),
    batch: () => ({ delete: mocks.batchDelete, commit: mocks.batchCommit }),
  },
}));

vi.mock("./deploymentSignals", () => ({
  readDeploymentSignals: mocks.signals,
}));

import {
  buildHealthSnapshot,
  readHealthHistory,
  recordHealthSnapshot,
  snapshotDocId,
  summariseHistory,
  type HealthSnapshot,
} from "./healthHistory";

const healthySignals = {
  status: "healthy" as const,
  redis: { status: "connected" },
  appCheck: { enforced: true, status: "enforced" },
  errors: { trackedLast10Min: 0 },
  crons: { degraded: false },
  tracking: { status: "india-post" },
  sentry: { release: "abc1234", booted: true, sourceMapsEnabled: true },
};

const snap = (at: string, status: "healthy" | "degraded"): HealthSnapshot => ({
  at,
  status,
  errorsRecent: 0,
  cronsDegraded: false,
  redisConnected: true,
  appCheckEnforced: true,
  trackingConfigured: true,
});

describe("snapshotDocId", () => {
  it("buckets by UTC hour so a duplicated tick overwrites its own slot", () => {
    const first = snapshotDocId(new Date("2026-12-15T09:01:00Z"));
    const later = snapshotDocId(new Date("2026-12-15T09:59:00Z"));
    const nextHour = snapshotDocId(new Date("2026-12-15T10:00:00Z"));

    expect(first).toBe("2026121509");
    expect(later).toBe(first);
    expect(nextHour).toBe("2026121510");
  });
});

describe("summariseHistory", () => {
  it("counts checks rather than claiming an uptime figure", () => {
    const summary = summariseHistory([
      snap("2026-12-15T09:00:00Z", "healthy"),
      snap("2026-12-15T08:00:00Z", "degraded"),
      snap("2026-12-15T07:00:00Z", "healthy"),
    ]);

    expect(summary).toEqual({
      checks: 3,
      degraded: 1,
      healthy: 2,
      since: "2026-12-15T07:00:00Z",
    });
  });

  it("reports no history without inventing one", () => {
    expect(summariseHistory([])).toEqual({
      checks: 0,
      degraded: 0,
      healthy: 0,
      since: null,
    });
  });
});

describe("buildHealthSnapshot", () => {
  it("maps the signals onto the stored shape", async () => {
    mocks.signals.mockResolvedValue({
      ...healthySignals,
      status: "degraded",
      crons: { degraded: true },
      errors: { trackedLast10Min: 4 },
      tracking: { status: "placeholder" },
    });

    const snapshot = await buildHealthSnapshot(
      new Date("2026-12-15T09:30:00Z")
    );

    expect(snapshot).toEqual({
      at: "2026-12-15T09:30:00.000Z",
      status: "degraded",
      errorsRecent: 4,
      cronsDegraded: true,
      redisConnected: true,
      appCheckEnforced: true,
      trackingConfigured: false,
    });
  });
});

describe("recordHealthSnapshot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.signals.mockResolvedValue(healthySignals);
    mocks.docSet.mockResolvedValue(undefined);
    mocks.whereGet.mockResolvedValue({ empty: true, docs: [], size: 0 });
    mocks.batchCommit.mockResolvedValue(undefined);
  });

  it("writes the hour's snapshot", async () => {
    const result = await recordHealthSnapshot(new Date("2026-12-15T09:05:00Z"));

    expect(result.written).toBe(true);
    expect(mocks.docSet).toHaveBeenCalledWith(
      expect.objectContaining({ status: "healthy" }),
      { merge: true }
    );
  });

  it("prunes expired snapshots in one batch", async () => {
    mocks.whereGet.mockResolvedValue({
      empty: false,
      size: 2,
      docs: [{ ref: "a" }, { ref: "b" }],
    });

    const result = await recordHealthSnapshot(new Date("2026-12-15T09:05:00Z"));

    expect(result.pruned).toBe(2);
    expect(mocks.batchDelete).toHaveBeenCalledTimes(2);
    expect(mocks.batchCommit).toHaveBeenCalledTimes(1);
  });

  it("reports a failed write instead of throwing into the cron tick", async () => {
    mocks.docSet.mockRejectedValue(new Error("permission denied"));

    const result = await recordHealthSnapshot(new Date("2026-12-15T09:05:00Z"));

    expect(result.written).toBe(false);
  });
});

describe("readHealthHistory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns snapshots newest first with a summary", async () => {
    mocks.orderLimitGet.mockResolvedValue({
      docs: [
        { data: () => snap("2026-12-15T09:00:00Z", "degraded") },
        { data: () => snap("2026-12-15T08:00:00Z", "healthy") },
      ],
    });

    const { snapshots, summary } = await readHealthHistory(24);

    expect(snapshots).toHaveLength(2);
    expect(summary.checks).toBe(2);
    expect(summary.degraded).toBe(1);
  });

  it("returns an empty history rather than throwing when the read fails", async () => {
    mocks.orderLimitGet.mockRejectedValue(new Error("index missing"));

    const { snapshots, summary } = await readHealthHistory(24);

    expect(snapshots).toEqual([]);
    expect(summary.checks).toBe(0);
  });
});
