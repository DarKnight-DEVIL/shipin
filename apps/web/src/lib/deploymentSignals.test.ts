import { describe, it, expect } from "vitest";

import { composeSignals, type SignalInputs } from "./deploymentSignals";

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
