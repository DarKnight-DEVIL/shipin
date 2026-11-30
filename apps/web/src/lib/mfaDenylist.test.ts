import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The revocation list is the only thing that can invalidate an already-issued
 * session, so its failure modes matter more than its happy path: an unknown
 * answer must never read as "not revoked" in production.
 */

const h = vi.hoisted(() => ({
  set: vi.fn(),
  exists: vi.fn(),
  captureServerError: vi.fn(),
  env: { url: "https://redis.example.upstash.io", token: "token" },
  isProduction: false,
  degradedMode: "",
  degradedSeconds: "",
}));

vi.mock("@/lib/errorTracking", () => ({
  captureServerError: (...args: unknown[]) => h.captureServerError(...args),
}));

vi.mock("@upstash/redis", () => ({
  // A class so the module can `new Redis(...)`; instances share the spies.
  Redis: class {
    set = h.set;
    exists = h.exists;
  },
}));

vi.mock("@/config/env", () => ({
  get serverEnv() {
    return {
      UPSTASH_REDIS_REST_URL: h.env.url,
      UPSTASH_REDIS_REST_TOKEN: h.env.token,
      MFA_DENYLIST_DEGRADED_MODE: h.degradedMode,
      MFA_DENYLIST_DEGRADED_SECONDS: h.degradedSeconds,
    };
  },
  get isProduction() {
    return h.isProduction;
  },
  get isMfaDenylistOptional() {
    return h.env.url !== "" && h.env.token !== "";
  },
}));

/**
 * The module caches its Redis client, so each test reloads it after adjusting
 * the environment.
 */
async function load() {
  vi.resetModules();
  return import("./mfaDenylist");
}

/** Every alert this module raised with the given code. */
function alertsWith(code: string): number {
  return h.captureServerError.mock.calls.filter(
    ([, options]) => (options as { code?: string } | undefined)?.code === code
  ).length;
}

beforeEach(() => {
  h.set.mockReset().mockResolvedValue("OK");
  h.exists.mockReset().mockResolvedValue(1);
  h.env = { url: "https://redis.example.upstash.io", token: "token" };
  h.isProduction = false;
  h.degradedMode = "";
  h.degradedSeconds = "";
  h.captureServerError.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("denyMfaSession", () => {
  it("stores the session id for the rest of its lifetime", async () => {
    const { denyMfaSession, mfaDenylistKey } = await load();
    const now = 2_000_000_000_000;

    await denyMfaSession("jti-1", Math.floor(now / 1000) + 900, now);

    expect(h.set).toHaveBeenCalledWith(mfaDenylistKey("jti-1"), "1", {
      ex: 900,
    });
  });

  it("skips a session that has already expired", async () => {
    const { denyMfaSession } = await load();
    const now = 2_000_000_000_000;

    // Nothing can verify it any more, and Redis rejects a negative TTL.
    await denyMfaSession("jti-1", Math.floor(now / 1000) - 1, now);

    expect(h.set).not.toHaveBeenCalled();
  });

  it("does not throw when the store rejects the write", async () => {
    h.set.mockRejectedValue(new Error("redis down"));
    const { denyMfaSession } = await load();

    // Sign-out is in progress; a failed revocation must not block it.
    await expect(
      denyMfaSession("jti-1", Date.now() / 1000 + 600)
    ).resolves.toBeUndefined();
    expect(alertsWith("MFA_DENYLIST_WRITE_FAILED")).toBe(1);
  });
});

describe("isMfaSessionDenied", () => {
  it("reports a revoked session", async () => {
    const { isMfaSessionDenied, mfaDenylistKey } = await load();

    await expect(isMfaSessionDenied("jti-1")).resolves.toBe(true);
    expect(h.exists).toHaveBeenCalledWith(mfaDenylistKey("jti-1"));
  });

  it("reports a live session", async () => {
    h.exists.mockResolvedValue(0);
    const { isMfaSessionDenied } = await load();

    await expect(isMfaSessionDenied("jti-1")).resolves.toBe(false);
  });

  it("fails closed when the store is unreachable", async () => {
    h.exists.mockRejectedValue(new Error("redis down"));
    const { isMfaSessionDenied } = await load();

    // Unknown revocation status must not grant admin access.
    await expect(isMfaSessionDenied("jti-1")).resolves.toBe(true);
    expect(alertsWith("MFA_DENYLIST_READ_FAILED")).toBe(1);
  });

  it("fails closed in production when no store is configured", async () => {
    h.env = { url: "", token: "" };
    h.isProduction = true;
    const { isMfaSessionDenied } = await load();

    await expect(isMfaSessionDenied("jti-1")).resolves.toBe(true);
    expect(alertsWith("MFA_DENYLIST_UNCONFIGURED")).toBe(1);
  });

  it("allows sessions in development without a store", async () => {
    h.env = { url: "", token: "" };
    const { isMfaSessionDenied } = await load();

    // Local development has no Redis; revocation simply is not available.
    await expect(isMfaSessionDenied("jti-1")).resolves.toBe(false);
    expect(h.exists).not.toHaveBeenCalled();
  });

  it("honours the E2E opt-out instead of failing closed", async () => {
    h.env = { url: "", token: "" };
    h.isProduction = true;
    process.env["MFA_DENYLIST_OPTIONAL"] = "1";

    try {
      const { isMfaSessionDenied } = await load();

      // Without this, every elevation on a store-less production build (the
      // local E2E run) is rejected and the passkey cookie authorizes nothing.
      await expect(isMfaSessionDenied("jti-1")).resolves.toBe(false);
    } finally {
      delete process.env["MFA_DENYLIST_OPTIONAL"];
    }
  });
});

describe("denylistMode / denylistOpenRequested", () => {
  afterEach(() => {
    // The ack gate reads process.env directly (the same pattern as
    // MFA_DENYLIST_OPTIONAL), so stubs must never outlive their test — a leaked
    // NODE_ENV=production would flip every later test's breaker semantics.
    vi.unstubAllEnvs();
  });

  it("is closed and reports nothing requested when no mode is set", async () => {
    const { denylistMode, denylistOpenRequested } = await load();

    expect(denylistMode()).toBe("closed");
    expect(denylistOpenRequested()).toBe(false);
  });

  it("honours open outside production without an acknowledgement", async () => {
    h.degradedMode = "open";
    vi.stubEnv("NODE_ENV", "development");
    const { denylistMode, denylistOpenRequested } = await load();

    expect(denylistOpenRequested()).toBe(true);
    expect(denylistMode()).toBe("open");
  });

  it("downgrades a production open to closed while the ack is missing", async () => {
    // One variable meaning both "the operator chose this" and "the environment
    // happens to carry it" is how a copied .env arms a fail-open breaker on a
    // deployment nobody decided to open. Without the ack the mode falls back
    // to closed — sessions are refused while the store is dark, never accepted
    // without a revocation check.
    h.degradedMode = "open";
    vi.stubEnv("NODE_ENV", "production");
    const { denylistMode, denylistOpenRequested } = await load();

    expect(denylistOpenRequested()).toBe(true);
    expect(denylistMode()).toBe("closed");
  });

  it("arms a production open when the acknowledgement is present", async () => {
    h.degradedMode = "open";
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MFA_DENYLIST_DEGRADED_ACK", "1");
    const { denylistMode } = await load();

    expect(denylistMode()).toBe("open");
  });

  it("treats any ack value other than 1 as absent", async () => {
    // "true" or "yes" must not arm the breaker: the ack has one spelling, so
    // an operator who typed something else sees the boot error instead.
    h.degradedMode = "open";
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MFA_DENYLIST_DEGRADED_ACK", "true");
    const { denylistMode } = await load();

    expect(denylistMode()).toBe("closed");
  });

  it("exposes requestedOpen even when the ack downgraded the mode", async () => {
    // /api/health has to be able to say "the environment asked for open and is
    // not running it" — the mismatch an operator believes is something else.
    h.degradedMode = "open";
    vi.stubEnv("NODE_ENV", "production");
    const { mfaDenylistStatus } = await load();

    expect(mfaDenylistStatus()).toMatchObject({
      mode: "closed",
      requestedOpen: true,
    });
  });
});
