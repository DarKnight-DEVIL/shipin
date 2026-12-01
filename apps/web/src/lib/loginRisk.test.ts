/** Unit tests for the login risk scorer and its signed device cookie. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";

import {
  LOGIN_RISK_FREE_ATTEMPTS,
  createDeviceCookieValue,
  evaluateLoginRisk,
  issueDeviceId,
  recordLoginAttempt,
  recordLoginFailure,
  setLoginRiskStoreForTests,
  verifyDeviceCookie,
} from "./loginRisk";

type State = { attempts: number; failures: number; lastAttemptAt: number };

/**
 * In-memory replacement for the Redis store: same seam, no network, and each
 * test starts empty.
 */
function useMemoryStore(): Map<string, State> {
  const rows = new Map<string, State>();

  setLoginRiskStoreForTests({
    async read(key) {
      return rows.get(key) ?? null;
    },
    // Atomic by construction: each bump reads and writes inside one call,
    // mirroring the Redis HINCRBY pipeline the real store uses.
    async bump(key, { failed, now }) {
      const current = rows.get(key) ?? {
        attempts: 0,
        failures: 0,
        lastAttemptAt: 0,
      };
      rows.set(key, {
        attempts: current.attempts + 1,
        failures: current.failures + (failed ? 1 : 0),
        lastAttemptAt: now,
      });
    },
  });

  return rows;
}

describe("loginRisk — evaluateLoginRisk", () => {
  beforeEach(() => {
    useMemoryStore();
  });

  it("allows a first attempt when no state exists", async () => {
    const decision = await evaluateLoginRisk({ email: "user@example.com" });

    expect(decision.allowed).toBe(true);
    expect(decision.retryAfterMs).toBe(0);
    expect(decision.degraded).toBe(false);
  });

  it("keeps the first attempts free", async () => {
    const now = 100_000;

    for (let attempt = 0; attempt < LOGIN_RISK_FREE_ATTEMPTS; attempt += 1) {
      await recordLoginAttempt({ email: "user@example.com", now });
    }

    const decision = await evaluateLoginRisk({
      email: "user@example.com",
      now,
    });

    expect(decision.allowed).toBe(true);
    expect(decision.retryAfterMs).toBe(0);
  });

  it("earns a one second delay on the attempt after the free window", async () => {
    const now = 100_000;

    for (let attempt = 0; attempt <= LOGIN_RISK_FREE_ATTEMPTS; attempt += 1) {
      await recordLoginAttempt({ email: "user@example.com", now });
    }

    const decision = await evaluateLoginRisk({
      email: "user@example.com",
      now,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.retryAfterMs).toBe(1_000);
  });

  it("decays once the earned delay has elapsed", async () => {
    const now = 100_000;

    for (let attempt = 0; attempt <= LOGIN_RISK_FREE_ATTEMPTS; attempt += 1) {
      await recordLoginAttempt({ email: "user@example.com", now });
    }

    const decision = await evaluateLoginRisk({
      email: "user@example.com",
      now: now + 1_000,
    });

    expect(decision.allowed).toBe(true);
    expect(decision.retryAfterMs).toBe(0);
  });

  it("weighs a reported failure double", async () => {
    const now = 200_000;

    await recordLoginFailure({ email: "user@example.com", now });

    const decision = await evaluateLoginRisk({
      email: "user@example.com",
      now,
    });

    // One failure is level 2, which is a two second wait.
    expect(decision.allowed).toBe(false);
    expect(decision.retryAfterMs).toBe(2_000);
  });

  it("counts a shared device against every account it touches", async () => {
    const now = 300_000;

    for (let attempt = 0; attempt <= LOGIN_RISK_FREE_ATTEMPTS; attempt += 1) {
      await recordLoginAttempt({ deviceId: "device-1", now });
    }

    const otherAccount = await evaluateLoginRisk({
      email: "other@example.com",
      deviceId: "device-1",
      now,
    });

    expect(otherAccount.allowed).toBe(false);
    expect(otherAccount.retryAfterMs).toBe(1_000);
  });

  it("does not leak one device's history to another", async () => {
    const now = 400_000;

    for (let attempt = 0; attempt <= LOGIN_RISK_FREE_ATTEMPTS; attempt += 1) {
      await recordLoginAttempt({ deviceId: "device-1", now });
    }

    const freshDevice = await evaluateLoginRisk({
      email: "other@example.com",
      deviceId: "device-2",
      now,
    });

    expect(freshDevice.allowed).toBe(true);
    expect(freshDevice.retryAfterMs).toBe(0);
  });

  it("fails open when the store throws", async () => {
    setLoginRiskStoreForTests({
      async read() {
        throw new Error("store down");
      },
      async bump() {
        throw new Error("store down");
      },
    });

    const decision = await evaluateLoginRisk({ email: "user@example.com" });

    expect(decision.allowed).toBe(true);
    expect(decision.retryAfterMs).toBe(0);
    expect(decision.degraded).toBe(true);
  });

  it("fails open when a write throws", async () => {
    setLoginRiskStoreForTests({
      async read() {
        return null;
      },
      async bump() {
        throw new Error("store down");
      },
    });

    await expect(
      recordLoginFailure({ email: "user@example.com" })
    ).resolves.toBeUndefined();

    const decision = await evaluateLoginRisk({ email: "user@example.com" });
    expect(decision.allowed).toBe(true);
    expect(decision.degraded).toBe(false);
  });

  it("counts concurrent attempts without losing an update", async () => {
    // The old store did read-modify-write per key: two attempts in flight
    // could both read the same state and one increment was lost. The atomic
    // bump makes every increment land.
    const rows = useMemoryStore();
    const now = 100_000;

    await Promise.all([
      recordLoginAttempt({ email: "user@example.com", now }),
      recordLoginAttempt({ email: "user@example.com", now }),
      recordLoginAttempt({ email: "user@example.com", now }),
    ]);

    const key = [...rows.keys()].find((k) => k.includes("account"));
    expect(key).toBeDefined();
    expect(rows.get(key!)?.attempts).toBe(3);
  });

  it("parses the string values a Redis hash read returns", async () => {
    // Upstash HGETALL returns field values as strings ("4", not 4). The
    // scorer must read the same delay from "4" as from 4.
    setLoginRiskStoreForTests({
      async read() {
        return {
          attempts: "9",
          failures: "3",
          lastAttemptAt: String(100_000),
        };
      },
      async bump() {},
    });

    const decision = await evaluateLoginRisk({
      email: "user@example.com",
      now: 100_500,
    });

    // level = 3*2 + (9-3-3) = 9 → 1s * 2^8 = 256s, capped at 30s,
    // minus 500ms elapsed.
    expect(decision.allowed).toBe(false);
    expect(decision.retryAfterMs).toBe(29_500);
  });
});

describe("loginRisk — device cookie", () => {
  const SECRET = "a".repeat(48);
  let previousSecret: string | undefined;

  beforeEach(() => {
    previousSecret = process.env.MFA_SESSION_SECRET;
    process.env.MFA_SESSION_SECRET = SECRET;
  });

  afterEach(() => {
    if (previousSecret === undefined) delete process.env.MFA_SESSION_SECRET;
    else process.env.MFA_SESSION_SECRET = previousSecret;
  });

  it("round-trips a signed device id", () => {
    const deviceId = issueDeviceId();
    const token = createDeviceCookieValue(deviceId);

    expect(token).not.toBeNull();
    expect(verifyDeviceCookie(token)).toBe(deviceId);
  });

  it("rejects a tampered id", () => {
    const token = createDeviceCookieValue(issueDeviceId())!;
    const [version, , signature] = token.split(".");
    const forged = `${version}.00000000-0000-0000-0000-000000000000.${signature}`;

    expect(verifyDeviceCookie(forged)).toBeNull();
  });

  it("rejects a token signed with another key", () => {
    const token = createDeviceCookieValue(issueDeviceId())!;

    process.env.MFA_SESSION_SECRET = "b".repeat(48);

    expect(verifyDeviceCookie(token)).toBeNull();
  });

  it("rejects malformed tokens", () => {
    expect(verifyDeviceCookie(null)).toBeNull();
    expect(verifyDeviceCookie("")).toBeNull();
    expect(verifyDeviceCookie("v1.only-two-parts")).toBeNull();
    expect(verifyDeviceCookie("v1.a b.signature")).toBeNull();
  });

  it("issues nothing when the signing secret is unusable", () => {
    delete process.env.MFA_SESSION_SECRET;

    expect(createDeviceCookieValue(issueDeviceId())).toBeNull();
    expect(verifyDeviceCookie("v1.abc.signature")).toBeNull();
  });
});
