import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The breaker's contract: trip after N consecutive failures, reject while
 * open, let one probe through after the cooldown, close on success, and fail
 * open in every Redis-outage case - a broken counter must never block sends.
 */

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  del: vi.fn(),
  incr: vi.fn(),
  expire: vi.fn(),
  noRedis: false,
  redisError: false,
}));

vi.mock("./redisRateLimiter", () => ({
  getSharedRedisClient: () => {
    if (mocks.noRedis) return null;
    if (mocks.redisError) return null;
    return {
      get: mocks.get,
      set: mocks.set,
      del: mocks.del,
      incr: mocks.incr,
      expire: mocks.expire,
    };
  },
}));

import {
  DEFAULT_CIRCUIT_OPTIONS,
  isCircuitAllowing,
  recordCircuitFailure,
  recordCircuitSuccess,
  resetCircuit,
} from "./circuitBreaker";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  mocks.get.mockReset();
  mocks.set.mockReset();
  mocks.del.mockReset();
  mocks.incr.mockReset();
  mocks.expire.mockReset();
  mocks.noRedis = false;
  mocks.redisError = false;
});

describe("isCircuitAllowing", () => {
  it("allows with no state in Redis", async () => {
    mocks.get.mockResolvedValue(null);
    expect(await isCircuitAllowing("whatsapp")).toBe(true);
  });

  it("rejects while the circuit is open", async () => {
    mocks.get.mockResolvedValue(60_000); // open until t+60s; now is t+0
    expect(await isCircuitAllowing("whatsapp")).toBe(false);
  });

  it("lets the first call past the cooldown through (half-open)", async () => {
    mocks.get.mockResolvedValue(60_000);
    vi.advanceTimersByTime(60_001);
    expect(await isCircuitAllowing("whatsapp")).toBe(true);
  });

  it("fails open when Redis is missing or erroring", async () => {
    mocks.noRedis = true;
    expect(await isCircuitAllowing("whatsapp")).toBe(true);
    mocks.redisError = true;
    expect(await isCircuitAllowing("whatsapp")).toBe(true);
  });
});

describe("recordCircuitFailure", () => {
  it("counts failures and opens at the threshold", async () => {
    mocks.incr.mockResolvedValue(DEFAULT_CIRCUIT_OPTIONS.failureThreshold);
    mocks.expire.mockResolvedValue(1);
    mocks.set.mockResolvedValue("OK");
    mocks.del.mockResolvedValue(1);

    await recordCircuitFailure("whatsapp");

    expect(mocks.set).toHaveBeenCalledWith(
      "circuit:whatsapp:openUntil",
      60_000,
      { px: 60_000 }
    );
    // The counter is consumed once it trips.
    expect(mocks.del).toHaveBeenCalledWith("circuit:whatsapp:failures");
  });

  it("keeps counting below the threshold without opening", async () => {
    mocks.incr.mockResolvedValue(2);
    mocks.expire.mockResolvedValue(1);

    await recordCircuitFailure("whatsapp");

    expect(mocks.set).not.toHaveBeenCalled();
    // The window is armed when the counter is created, not re-armed on every
    // failure (that kept a steady stream of isolated failures alive).
    expect(mocks.expire).not.toHaveBeenCalled();
  });

  it("arms the counter window on the first failure in a window", async () => {
    mocks.incr.mockResolvedValue(1);
    mocks.expire.mockResolvedValue(1);

    await recordCircuitFailure("whatsapp");

    expect(mocks.expire).toHaveBeenCalledWith("circuit:whatsapp:failures", 300);
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("never throws when Redis is down", async () => {
    mocks.redisError = true;
    await expect(recordCircuitFailure("whatsapp")).resolves.toBeUndefined();
  });
});

describe("recordCircuitSuccess", () => {
  it("clears failures and the open window", async () => {
    mocks.del.mockResolvedValue(1);

    await recordCircuitSuccess("whatsapp");

    expect(mocks.del).toHaveBeenCalledWith("circuit:whatsapp:failures");
    expect(mocks.del).toHaveBeenCalledWith("circuit:whatsapp:openUntil");
  });

  it("never throws when Redis is down", async () => {
    mocks.redisError = true;
    await expect(recordCircuitSuccess("whatsapp")).resolves.toBeUndefined();
  });
});

describe("resetCircuit", () => {
  it("clears both keys (the operator reset after a fix)", async () => {
    mocks.del.mockResolvedValue(1);
    await resetCircuit("whatsapp");
    expect(mocks.del).toHaveBeenCalledTimes(2);
  });
});
