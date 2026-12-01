// @vitest-environment node

/**
 * The App Check rejections that carry a *reason*.
 *
 * `/api/health` answers "how many requests were refused", and that number alone cannot
 * tell a reCAPTCHA quota outage from a client shipping a broken site key. These are the
 * paths that record the why - in the shared store when there is one, locally when there
 * is not - and the ones that must not throw when the store is unreachable, because a
 * rejected request is already a bad moment for the user.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const DETAIL_HASH = "shipin:appcheck:invalid-details";

const state = vi.hoisted(() => ({
  redis: null as {
    hincrby: ReturnType<typeof vi.fn>;
    expire: ReturnType<typeof vi.fn>;
    hgetall: ReturnType<typeof vi.fn>;
  } | null,
  warn: vi.fn(),
}));

vi.mock("./redisRateLimiter", () => ({
  getSharedRedisClient: () => state.redis,
}));

vi.mock("./logger", () => ({
  childLogger: () => ({
    info: vi.fn(),
    warn: (...args: unknown[]) => state.warn(...args),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

import {
  recordAppCheckFailureReason,
  recordAppCheckRejection,
  readAppCheckRejections,
  resetAppCheckMetricsForTests,
} from "./appCheckMetrics";

const BUCKET_MS = 5 * 60 * 1000;
const NOW = 1_700_000_000_000;

beforeEach(() => {
  state.redis = null;
  state.warn.mockReset();
  resetAppCheckMetricsForTests();
});

describe("recordAppCheckFailureReason", () => {
  it("writes the reason to the shared store and gives it a TTL", async () => {
    const hincrby = vi.fn().mockResolvedValue(1);
    const expire = vi.fn().mockResolvedValue(1);
    state.redis = { hincrby, expire, hgetall: vi.fn().mockResolvedValue({}) };

    recordAppCheckFailureReason("token expired", NOW);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // The stored field is the fixed label, not the caller's detail.
    expect(hincrby).toHaveBeenCalledWith(
      DETAIL_HASH,
      `${Math.floor(NOW / BUCKET_MS)}:unrecognized`,
      1
    );
    // Without the expiry the hash grows forever, one field per distinct message.
    expect(expire).toHaveBeenCalledWith(DETAIL_HASH, expect.any(Number));
  });

  it("logs and survives a store that refuses the write", async () => {
    state.redis = {
      hincrby: vi.fn().mockRejectedValue(new Error("store down")),
      expire: vi.fn().mockResolvedValue(1),
      hgetall: vi.fn().mockResolvedValue({}),
    };

    expect(() => recordAppCheckFailureReason("bad token", NOW)).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();

    expect(state.warn).toHaveBeenCalledWith(
      "Could not record an App Check failure reason",
      expect.objectContaining({ error: "store down" })
    );
  });

  it("counts locally when there is no shared store, and health reports it", async () => {
    recordAppCheckFailureReason("invalid-signature", NOW);

    const status = await readAppCheckRejections(NOW);

    // The local map is what a development deployment, or a degraded store, reports.
    expect(status.invalidReasons["invalid-signature"]).toBe(1);
  });

  it("collapses a free-form detail instead of publishing it", async () => {
    recordAppCheckFailureReason("unrecognized|no-code|store said: nope", NOW);

    const status = await readAppCheckRejections(NOW);

    // The probe is public: only a fixed label is reported, never the detail.
    expect(status.invalidReasons).toEqual({ unrecognized: 1 });
  });

  it("strips token claims recorded beside the label", async () => {
    recordAppCheckFailureReason(
      "audience-mismatch len=847 parts=3 aud=123456789 iss=https://securetoken.googleapis.com expires-in=-5s",
      NOW
    );

    const status = await readAppCheckRejections(NOW);

    expect(status.invalidReasons).toEqual({ "audience-mismatch": 1 });
    expect(JSON.stringify(status.invalidReasons)).not.toContain("aud=");
  });

  it("normalises a bucket written before the allowlist", async () => {
    state.redis = {
      hincrby: vi.fn(),
      expire: vi.fn(),
      hgetall: vi.fn(async (key: string) => {
        if (key !== DETAIL_HASH) return {};

        return {
          [`${Math.floor(NOW / BUCKET_MS)}:audience-mismatch aud=123456789 iss=https://securetoken.googleapis.com`]: 2,
        };
      }),
    };

    const status = await readAppCheckRejections(NOW);

    expect(status.invalidReasons).toEqual({ "audience-mismatch": 2 });
  });

  it("aggregates the same reason across buckets", async () => {
    recordAppCheckFailureReason("time-invalid", NOW);
    recordAppCheckFailureReason("time-invalid", NOW + BUCKET_MS);

    const status = await readAppCheckRejections(NOW + BUCKET_MS);

    expect(status.invalidReasons["time-invalid"]).toBe(2);
  });
});

describe("recordAppCheckRejection", () => {
  it("logs and survives a store that refuses the count", async () => {
    state.redis = {
      hincrby: vi.fn().mockRejectedValue(new Error("store down")),
      expire: vi.fn().mockResolvedValue(1),
      hgetall: vi.fn().mockResolvedValue({}),
    };

    expect(() => recordAppCheckRejection("missing", NOW)).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();

    expect(state.warn).toHaveBeenCalledWith(
      "Could not record an App Check rejection in the shared store",
      expect.objectContaining({ error: "store down" })
    );
  });
});
