/**
 * The counter's contract is narrow, so these tests pin exactly it:
 *
 *   - off by default: no Redis client, no write, no error;
 *   - on: one pipeline with the three counters and a TTL, keyed by UTC day and
 *     route so the console and the deploy cannot disagree about "today";
 *   - sampled: the injected randomness decides, and an unreadable rate falls
 *     back to the default rather than to "record everything";
 *   - fail-open: a Redis failure is logged, never thrown into a page handler;
 *   - misconfigured: enabled without Upstash warns once and names what is missing,
 *     so an empty report is not mistaken for "no traffic".
 *
 * The Redis client is mocked as a class because the module does `new Redis()`,
 * and the module is re-imported per test so its lazy client cache cannot carry
 * a store configured by an earlier case.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  url: "https://example.upstash.io" as string,
  token: "test-token" as string,
  pipeline: vi.fn(),
  hincrby: vi.fn(),
  expire: vi.fn(),
  exec: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@upstash/redis", () => ({
  Redis: class {
    pipeline = () => h.pipeline();
  },
}));

vi.mock("@/config/env", () => ({
  get serverEnv() {
    return {
      UPSTASH_REDIS_REST_URL: h.url,
      UPSTASH_REDIS_REST_TOKEN: h.token,
    };
  },
}));

vi.mock("@/lib/logger", () => ({
  childLogger: () => ({
    warn: h.warn,
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

type Module = typeof import("./adminReadMetrics");

async function load(): Promise<Module> {
  vi.resetModules();
  return import("./adminReadMetrics");
}

const sample = { route: "requests", docsRead: 120, limit: 100 } as const;

beforeEach(() => {
  vi.clearAllMocks();

  h.url = "https://example.upstash.io";
  h.token = "test-token";

  delete process.env.ADMIN_READ_METRICS;
  delete process.env.ADMIN_READ_METRICS_SAMPLE_RATE;

  h.exec.mockResolvedValue([]);
  h.pipeline.mockImplementation(() => {
    const pipeline = {
      hincrby: (...args: unknown[]) => {
        h.hincrby(...args);
        return pipeline;
      },
      expire: (...args: unknown[]) => {
        h.expire(...args);
        return pipeline;
      },
      exec: h.exec,
    };

    return pipeline;
  });
});

describe("recordAdminRead — off by default", () => {
  it("does no work and writes nothing when the flag is unset", async () => {
    const { recordAdminRead } = await load();

    await recordAdminRead(sample);

    expect(h.pipeline).not.toHaveBeenCalled();
    expect(h.hincrby).not.toHaveBeenCalled();
    expect(h.exec).not.toHaveBeenCalled();
    expect(h.warn).not.toHaveBeenCalled();
  });

  it("is off for any value other than the exact opt-in", async () => {
    process.env.ADMIN_READ_METRICS = "true";
    const { recordAdminRead, isAdminReadMetricsEnabled } = await load();

    expect(isAdminReadMetricsEnabled()).toBe(false);
    await recordAdminRead(sample);

    expect(h.exec).not.toHaveBeenCalled();
  });
});

describe("recordAdminRead — enabled", () => {
  it("increments the three counters and sets the TTL in one pipeline", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "1";
    const { recordAdminRead, ADMIN_READ_METRICS_TTL_SECONDS } = await load();

    await recordAdminRead(sample, { now: new Date("2026-01-02T23:59:59Z") });

    expect(h.pipeline).toHaveBeenCalledTimes(1);
    expect(h.hincrby.mock.calls).toEqual([
      ["shipin:admin-read:2026-01-02:requests", "requests", 1],
      ["shipin:admin-read:2026-01-02:requests", "docs", 120],
      ["shipin:admin-read:2026-01-02:requests", "limit", 100],
    ]);
    expect(h.expire).toHaveBeenCalledWith(
      "shipin:admin-read:2026-01-02:requests",
      ADMIN_READ_METRICS_TTL_SECONDS
    );
    expect(h.exec).toHaveBeenCalledTimes(1);
  });

  it("keys each route separately so a busy list cannot mask a quiet one", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "1";
    const { recordAdminRead } = await load();

    await recordAdminRead(
      { route: "customers", docsRead: 110, limit: 100 },
      { now: new Date("2026-01-02T00:00:00Z") }
    );

    expect(h.hincrby.mock.calls[0]).toEqual([
      "shipin:admin-read:2026-01-02:customers",
      "requests",
      1,
    ]);
  });

  it("counts non-finite and negative values as zero instead of poisoning the hash", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "1";
    const { recordAdminRead } = await load();

    await recordAdminRead({
      route: "users",
      docsRead: Number.NaN,
      limit: 10.7,
    });

    expect(h.hincrby.mock.calls).toEqual([
      [expect.stringContaining(":users"), "requests", 1],
      [expect.stringContaining(":users"), "docs", 0],
      [expect.stringContaining(":users"), "limit", 10],
    ]);
  });

  it("warns once, naming the missing variables, when enabled without a store", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "1";
    h.url = "";
    h.token = "";
    const { recordAdminRead } = await load();

    await expect(recordAdminRead(sample)).resolves.toBeUndefined();
    await expect(recordAdminRead(sample)).resolves.toBeUndefined();

    expect(h.pipeline).not.toHaveBeenCalled();
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn).toHaveBeenCalledWith(
      expect.stringContaining("Upstash is not configured"),
      { missing: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"] }
    );
  });

  it("warns on the first request even when that request would not be sampled", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "0.1";
    h.token = "";
    const { recordAdminRead } = await load();

    await recordAdminRead(sample, { random: () => 0.99 });

    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn).toHaveBeenCalledWith(expect.any(String), {
      missing: ["UPSTASH_REDIS_REST_TOKEN"],
    });
  });
});

describe("recordAdminRead — sampling", () => {
  it("skips a request whose random draw is above the rate", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "0.5";
    const { recordAdminRead } = await load();

    await recordAdminRead(sample, { random: () => 0.9 });

    expect(h.exec).not.toHaveBeenCalled();
  });

  it("records a request whose draw is below the rate", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "0.5";
    const { recordAdminRead } = await load();

    await recordAdminRead(sample, { random: () => 0.1 });

    expect(h.exec).toHaveBeenCalledTimes(1);
  });

  it("treats a zero rate as disabled", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "0";
    const { recordAdminRead } = await load();

    await recordAdminRead(sample, { random: () => 0 });

    expect(h.exec).not.toHaveBeenCalled();
  });

  it("falls back to the default rate when the configured one is not a number", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "ten-percent";
    const { recordAdminRead, adminReadSampleRate } = await load();

    expect(adminReadSampleRate()).toBe(0.1);

    // 0.5 >= 0.1: the default must not have collapsed to "record everything".
    await recordAdminRead(sample, { random: () => 0.5 });
    expect(h.exec).not.toHaveBeenCalled();

    await recordAdminRead(sample, { random: () => 0.05 });
    expect(h.exec).toHaveBeenCalledTimes(1);
  });

  it("clamps a rate above one to one", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "50";
    const { adminReadSampleRate } = await load();

    expect(adminReadSampleRate()).toBe(1);
  });
});

describe("recordAdminRead — failure policy", () => {
  it("swallows a Redis failure and logs it, so the page still renders", async () => {
    process.env.ADMIN_READ_METRICS = "1";
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE = "1";
    h.exec.mockRejectedValueOnce(new Error("upstash is down"));
    const { recordAdminRead } = await load();

    await expect(recordAdminRead(sample)).resolves.toBeUndefined();

    expect(h.warn).toHaveBeenCalledWith(
      "Admin read metrics could not be recorded",
      expect.objectContaining({ route: "requests", error: "upstash is down" })
    );
  });
});

describe("adminReadMetricsKey", () => {
  it("uses the UTC day, not the local one", async () => {
    const { adminReadMetricsKey } = await load();

    // 01:30 IST on the 3rd is still the 2nd in UTC.
    expect(
      adminReadMetricsKey("requests", new Date("2026-01-02T20:00:00Z"))
    ).toBe("shipin:admin-read:2026-01-02:requests");
  });
});
