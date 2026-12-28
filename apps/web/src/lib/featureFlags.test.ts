import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The flag resolution order and its failure behaviour are the contract:
 * runtime switch (Redis, cached) beats the env default, the env default beats
 * the registry default, and a Redis outage falls back open instead of taking
 * product surfaces down. The write path clears the cache so a toggle is not
 * shadowed by the reader's own TTL window.
 */

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  del: vi.fn(),
  noRedis: false,
}));

vi.mock("./redisRateLimiter", () => ({
  getSharedRedisClient: () =>
    mocks.noRedis
      ? null
      : {
          get: mocks.get,
          set: mocks.set,
          del: mocks.del,
        },
}));

import {
  FEATURE_FLAGS,
  FLAG_CACHE_TTL_MS,
  clearFlagCacheForTests,
  flagEnvName,
  getFeatureFlagStates,
  isFeatureEnabled,
  setRuntimeFlag,
} from "./featureFlags";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  clearFlagCacheForTests();
  mocks.get.mockReset();
  mocks.set.mockReset();
  mocks.del.mockReset();
  mocks.noRedis = false;
  delete process.env.FEATURE_FLAG_ADMIN_BROADCAST;
  delete process.env.FEATURE_FLAG_WHATSAPP_NOTIFICATIONS;
});

describe("flagEnvName", () => {
  it("maps camelCase flags to their UPPER_SNAKE env names", () => {
    expect(flagEnvName("adminBroadcast")).toBe("FEATURE_FLAG_ADMIN_BROADCAST");
    expect(flagEnvName("whatsappNotifications")).toBe(
      "FEATURE_FLAG_WHATSAPP_NOTIFICATIONS"
    );
  });
});

describe("isFeatureEnabled", () => {
  it("defaults to on with no override anywhere", async () => {
    mocks.get.mockResolvedValue(null);
    expect(await isFeatureEnabled("adminBroadcast")).toBe(true);
  });

  it("the runtime kill switch beats the env default", async () => {
    process.env.FEATURE_FLAG_WHATSAPP_NOTIFICATIONS = "off";
    mocks.get.mockResolvedValue("off");
    // Env says off anyway; flip the switch on and it wins.
    mocks.get.mockResolvedValue("on");
    expect(await isFeatureEnabled("whatsappNotifications")).toBe(true);
  });

  it("the env default pins a flag off when Redis holds no switch", async () => {
    mocks.get.mockResolvedValue(null);
    process.env.FEATURE_FLAG_WHATSAPP_NOTIFICATIONS = "off";
    expect(await isFeatureEnabled("whatsappNotifications")).toBe(false);
    // Case-insensitive and whitespace-tolerant, so a mistyped env var still works.
    process.env.FEATURE_FLAG_ADMIN_BROADCAST = " OFF ";
    expect(await isFeatureEnabled("adminBroadcast")).toBe(false);
  });

  it("caches the Redis switch for the TTL window", async () => {
    mocks.get.mockResolvedValue("off");
    expect(await isFeatureEnabled("adminBroadcast")).toBe(false);
    expect(mocks.get).toHaveBeenCalledTimes(1);

    // Inside the window: no second read even though Redis changed its mind.
    vi.advanceTimersByTime(FLAG_CACHE_TTL_MS - 1);
    expect(await isFeatureEnabled("adminBroadcast")).toBe(false);
    expect(mocks.get).toHaveBeenCalledTimes(1);

    // Past the window: the switch is read again.
    vi.advanceTimersByTime(1);
    await isFeatureEnabled("adminBroadcast");
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });

  it("falls back open when Redis is unreachable", async () => {
    mocks.get.mockRejectedValue(new Error("redis down"));
    expect(await isFeatureEnabled("adminBroadcast")).toBe(true);
    expect(await isFeatureEnabled("whatsappNotifications")).toBe(true);
  });

  it("fails closed on unfamiliar switch values", async () => {
    for (const value of ["1", "false", "0", "yes"]) {
      clearFlagCacheForTests();
      mocks.get.mockResolvedValue(value);
      expect(await isFeatureEnabled("adminBroadcast")).toBe(false);
    }
  });

  it("enables on an explicit 'on'", async () => {
    clearFlagCacheForTests();
    mocks.get.mockResolvedValue("on");
    expect(await isFeatureEnabled("adminBroadcast")).toBe(true);
  });
});

describe("getFeatureFlagStates", () => {
  it("reports every registered flag with its source", async () => {
    mocks.get.mockResolvedValueOnce("off").mockResolvedValueOnce(null);
    process.env.FEATURE_FLAG_WHATSAPP_NOTIFICATIONS = "off";

    const states = await getFeatureFlagStates();

    expect(states.map((s) => s.flag)).toEqual([...FEATURE_FLAGS]);
    const broadcast = states.find((s) => s.flag === "adminBroadcast");
    const whatsapp = states.find((s) => s.flag === "whatsappNotifications");
    expect(broadcast).toEqual({
      flag: "adminBroadcast",
      enabled: false,
      source: "runtime-switch",
    });
    expect(whatsapp).toEqual({
      flag: "whatsappNotifications",
      enabled: false,
      source: "env-default",
    });
  });
});

describe("setRuntimeFlag", () => {
  it("writes the kill switch and reports the new state", async () => {
    mocks.set.mockResolvedValue(1);
    mocks.get.mockResolvedValue("off");

    const state = await setRuntimeFlag("adminBroadcast", false);

    expect(mocks.set).toHaveBeenCalledWith(
      "featureflags:adminBroadcast",
      "off"
    );
    expect(state).toEqual({
      flag: "adminBroadcast",
      enabled: false,
      source: "runtime-switch",
    });
  });

  it("clearing a flag deletes the switch so the env default rules again", async () => {
    mocks.del.mockResolvedValue(1);
    mocks.get.mockResolvedValue(null);
    process.env.FEATURE_FLAG_ADMIN_BROADCAST = "off";

    const state = await setRuntimeFlag("adminBroadcast", true);

    expect(mocks.del).toHaveBeenCalledWith("featureflags:adminBroadcast");
    expect(state).toEqual({
      flag: "adminBroadcast",
      enabled: false,
      source: "env-default",
    });
  });

  it("a missing Redis client refuses the write instead of pretending it worked", async () => {
    mocks.noRedis = true;
    await expect(setRuntimeFlag("adminBroadcast", false)).rejects.toThrow(
      /Redis is not configured/
    );
  });

  it("clears the reader cache so the next read is fresh", async () => {
    mocks.get.mockResolvedValue("off");
    await isFeatureEnabled("adminBroadcast");

    mocks.set.mockResolvedValue(1);
    mocks.get.mockResolvedValue(null);
    await setRuntimeFlag("adminBroadcast", true);

    // Without the cache clear this read would return the cached "off".
    expect(await isFeatureEnabled("adminBroadcast")).toBe(true);
  });
});
