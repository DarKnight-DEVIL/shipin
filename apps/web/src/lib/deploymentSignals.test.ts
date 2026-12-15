import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  store: vi.fn(),
  appCheck: vi.fn(),
  rejections: vi.fn(),
  errors: vi.fn(),
  crons: vi.fn(),
  carriers: vi.fn(),
  loggedError: vi.fn(),
}));

vi.mock("@/lib/redisRateLimiter", () => ({
  getRateLimitStoreStatus: mocks.store,
}));
vi.mock("@/lib/appCheck", () => ({ getAppCheckStatus: mocks.appCheck }));
vi.mock("@/lib/appCheckMetrics", () => ({
  readAppCheckRejections: mocks.rejections,
}));
vi.mock("@/lib/errorTracking", () => ({ readErrorCounts: mocks.errors }));
vi.mock("@/lib/logger", () => ({
  logger: {
    error: mocks.loggedError,
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));
vi.mock("@/lib/cronHeartbeat", () => ({ readCronFreshness: mocks.crons }));
vi.mock("@/features/shipments/carriers", () => ({
  getIndiaPostStatus: mocks.carriers,
}));

import {
  composeSignals,
  readDeploymentSignals,
  type SignalInputs,
} from "./deploymentSignals";

/**
 * The wording that differs between production and development is asserted by
 * `/api/health`'s own tests; here the vitest environment is not production, so
 * the local branches are what these cases can pin. What matters for the status
 * pages is the mapping: which signal flips which state.
 */
const base: SignalInputs = {
  redisConfigured: true,
  appCheckEnforced: true,
  appCheckStatus: "enforced",
  rejectionsInvalid: 0,
  rejectionsMissing: 0,
  trackedErrorsRecent: 0,
  cronsUnavailable: false,
  staleCronCount: 0,
  indiaPostConfigured: true,
  sentryBooted: true,
  sentrySourceMapsEnabled: true,
  sentryConfigured: true,
  release: "abc1234",
};

describe("composeSignals", () => {
  it("reports healthy when every signal is clean", () => {
    const payload = composeSignals(base);

    expect(payload.status).toBe("healthy");
    expect(payload.redis?.status).toBe("connected");
    expect(payload.crons?.degraded).toBe(false);
    expect(payload.tracking?.status).toBe("india-post");
    expect(payload.errors?.trackedLast10Min).toBe(0);
    expect(payload.sentry).toMatchObject({
      release: "abc1234",
      booted: true,
      sourceMapsEnabled: true,
      configured: true,
    });
  });

  it("marks a stale heartbeat and an unreadable heartbeat the same way", () => {
    expect(composeSignals({ ...base, staleCronCount: 2 }).crons?.degraded).toBe(
      true
    );
    expect(
      composeSignals({ ...base, cronsUnavailable: true }).crons?.degraded
    ).toBe(true);

    const stale = composeSignals({ ...base, staleCronCount: 1 });
    expect(stale.status).toBe("degraded");
  });

  it("reports the unconfigured carrier feed as degraded and as a placeholder", () => {
    // This is the pairing the pages rely on: health-level `degraded`, page-level
    // "not available yet". Only production says the bare word `placeholder`.
    const payload = composeSignals({ ...base, indiaPostConfigured: false });

    expect(payload.status).toBe("degraded");
    expect(payload.tracking?.status).toContain("placeholder");
    expect(payload.tracking?.configured).toBeUndefined();
  });

  it("degrades on tracked errors", () => {
    const payload = composeSignals({ ...base, trackedErrorsRecent: 3 });

    expect(payload.errors?.trackedLast10Min).toBe(3);
    expect(payload.status).toBe("degraded");
  });

  it("passes App Check rejections through without collapsing them", () => {
    const payload = composeSignals({
      ...base,
      rejectionsInvalid: 4,
      rejectionsMissing: 1,
    });

    expect(payload.appCheck).toMatchObject({
      enforced: true,
      rejectionsInvalidToken: 4,
      rejectionsMissingToken: 1,
    });
  });

  it("reports the in-memory fallback outside production", () => {
    const payload = composeSignals({ ...base, redisConfigured: false });

    expect(payload.redis?.status).toContain("fallback");
  });
});

describe("readDeploymentSignals", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.store.mockReturnValue({ configured: true, degraded: false });
    mocks.appCheck.mockReturnValue({ enforced: true, status: "enforced" });
    mocks.rejections.mockResolvedValue({ invalid: 1, missing: 2 });
    mocks.errors.mockResolvedValue({ recent: 0 });
    mocks.crons.mockResolvedValue({ unavailable: false, stale: [] });
    mocks.carriers.mockReturnValue({ configured: false, degraded: true });
  });

  it("gathers every signal and composes the payload", async () => {
    const payload = await readDeploymentSignals();

    expect(payload.redis?.status).toBe("connected");
    expect(payload.appCheck).toMatchObject({
      enforced: true,
      rejectionsInvalidToken: 1,
      rejectionsMissingToken: 2,
    });
    expect(payload.crons?.degraded).toBe(false);
    expect(payload.tracking?.status).toContain("placeholder");
    expect(payload.status).toBe("degraded");
    expect(mocks.store).toHaveBeenCalledTimes(1);
    expect(mocks.crons).toHaveBeenCalledTimes(1);
  });

  it("treats an unreadable heartbeat as degraded", async () => {
    mocks.crons.mockResolvedValue({ unavailable: true, stale: [] });

    const payload = await readDeploymentSignals();

    expect(payload.crons?.degraded).toBe(true);
  });

  it("reports a pessimistic state instead of throwing when a source fails", async () => {
    // A status page that throws is worse than one that admits it could not tell,
    // and an invented all-clear is worse than either.
    mocks.errors.mockRejectedValue(new Error("firestore unavailable"));

    const payload = await readDeploymentSignals();

    expect(payload.status).toBe("degraded");
    expect(payload.crons?.degraded).toBe(true);
    expect(payload.redis?.status).toContain("fallback");
    expect(payload.sentry?.booted).toBe(false);
    // Silence is how the first version shipped broken: the fallback looked
    // plausible and nothing was written down.
    expect(mocks.loggedError).toHaveBeenCalledWith(
      "deployment-signals: read failed",
      expect.objectContaining({ code: "DEPLOYMENT_SIGNALS_FAILED" })
    );
  });
});
