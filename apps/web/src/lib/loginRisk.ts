/**
 * Cheap risk signal for sign-in, decided before the expensive verification.
 *
 * Password verification runs in Firebase Identity Platform, which already
 * applies App Check attestation and its own abuse protection. What that leaves
 * unaddressed is the shape of a credential-stuffing sweep: thousands of
 * addresses, one or two guesses per account, so no per-address budget and no
 * per-account lockout ever fires — and a lockout would be worse than useless,
 * because it lets an attacker lock a real customer out on purpose.
 *
 * So this module never locks anything. It measures velocity per account and per
 * device over a short window and returns a *delay* before the next attempt is
 * allowed through. A customer who mistypes a password waits a second; a sweep
 * that keeps hammering the same account or the same browser falls further and
 * further behind. The delay decays with the window: there is no state to
 * unlock, and a wait never turns into "your account is blocked".
 *
 * Signals, in the order they are trusted:
 *
 *  - Attempts per device (a signed HttpOnly cookie). The server mints the id,
 *    so a caller cannot choose one, but it can throw the cookie away and get a
 *    new one — this raises the cost of a script, it does not stop one.
 *  - Failures per account and per device, reported by the client after Firebase
 *    rejects the credentials. The server cannot see that verdict today (the
 *    password never reaches it), so this part is caller-supplied and a bot can
 *    simply not report. It is still worth having: it doubles the weight of a
 *    real failure when it is reported, and it costs nothing when it is not.
 *
 * Everything here fails OPEN. A missing Redis instance is a deployment gap, not
 * an abusive client, and this gate sitting in front of sign-in means failing
 * closed would be an outage for every customer — the exact mistake the route's
 * existing rate-limit branch documents.
 */

import "server-only";

import crypto from "crypto";

import { Redis } from "@upstash/redis";

import { serverEnv } from "@/config/env";

import { childLogger } from "./logger";
import { createSecureCookieHeader } from "./securityHeaders";
import { stableHash } from "./stableHash";

/** Signed device cookie. HttpOnly: page script has no reason to read it. */
export const LOGIN_DEVICE_COOKIE = "shipin_login_device";

/** Context string: keeps this key independent of every other use of the secret. */
const DEVICE_KEY_CONTEXT = "shipin.login-device.v1";

const DEVICE_TOKEN_VERSION = "v1";

/** The state we keep per account and per device is only useful inside a window. */
export const LOGIN_RISK_WINDOW_MS = 15 * 60 * 1000;

const WINDOW_SECONDS = Math.floor(LOGIN_RISK_WINDOW_MS / 1000);

/** A fresh browser is remembered, not trusted forever. */
export const LOGIN_DEVICE_TTL_SECONDS = 180 * 24 * 60 * 60;

/** First delay for the first unit of risk, doubling from there. */
export const LOGIN_RISK_BASE_DELAY_MS = 1_000;

/** Ceiling so a scripted client is throttled, not silently disconnected. */
export const LOGIN_RISK_MAX_DELAY_MS = 30_000;

/**
 * Attempts that never cost anything: a person mistypes, retries, reloads the
 * page. Only sustained pressure from one account or device starts to wait.
 */
export const LOGIN_RISK_FREE_ATTEMPTS = 3;

interface SubjectState {
  attempts: number;
  failures: number;
  lastAttemptAt: number;
}

/** Storage seam, injectable so the scoring logic is testable without Redis. */
export interface LoginRiskStore {
  read(key: string): Promise<unknown>;
  /**
   * Atomically add one attempt (and, when `failed`, one failure) to a subject.
   * One round trip, no read-modify-write: two concurrent attempts must both
   * count, and the write side costs a single Redis call instead of four
   * serial ones (the old GET→SET per key paid a full round trip each).
   */
  bump(
    key: string,
    input: { failed: boolean; now: number; ttlSeconds: number }
  ): Promise<void>;
}

let redis: Redis | null = null;

/** Lazy so importing this module never validates environment at load time. */
function getRedis(): Redis {
  if (redis) return redis;

  const url = serverEnv.UPSTASH_REDIS_REST_URL;
  const token = serverEnv.UPSTASH_REDIS_REST_TOKEN;

  if (typeof url !== "string" || !url.startsWith("https://") || !token) {
    throw new Error("Login risk requires the shared Redis store.");
  }

  redis = new Redis({ url, token });
  return redis;
}

const redisStore: LoginRiskStore = {
  async read(key) {
    // State lives in a hash, so a read is one HGETALL. Upstash returns hash
    // field values as strings; `normalizeState` parses them.
    return getRedis().hgetall(key);
  },
  async bump(key, { failed, now, ttlSeconds }) {
    // Atomic increments in one pipeline: no read-modify-write window, so
    // concurrent attempts cannot lose an update, and the whole bump is one
    // round trip instead of a GET plus a SET.
    await getRedis()
      .pipeline()
      .hincrby(key, "attempts", 1)
      .hincrby(key, "failures", failed ? 1 : 0)
      .hset(key, { lastAttemptAt: now })
      .expire(key, ttlSeconds)
      .exec();
  },
};

let store: LoginRiskStore = redisStore;

/** Test hook: replace the store; `null` restores the Redis-backed one. */
export function setLoginRiskStoreForTests(next: LoginRiskStore | null): void {
  store = next ?? redisStore;
}

const riskLogger = childLogger({ service: "login-risk" });

function normalizeState(value: unknown): SubjectState {
  if (typeof value !== "object" || value === null) {
    return { attempts: 0, failures: 0, lastAttemptAt: 0 };
  }

  const record = value as Record<string, unknown>;

  const count = (input: unknown): number => {
    if (typeof input === "number" && Number.isFinite(input)) {
      return Math.max(0, Math.floor(input));
    }
    // Upstash hash reads come back as strings ("4", not 4).
    if (typeof input === "string" && input.trim() !== "") {
      const parsed = Number(input);
      if (Number.isFinite(parsed)) return Math.max(0, Math.floor(parsed));
    }
    return 0;
  };

  return {
    attempts: count(record.attempts),
    failures: count(record.failures),
    lastAttemptAt: count(record.lastAttemptAt),
  };
}

/** Account key: a hash, so the store never holds an address or an email.
 *  The v2 prefix keeps the hash format away from the old JSON-string keys,
 *  which expire with the window; hash commands against a string key would
 *  fail with WRONGTYPE. */
export function accountRiskKey(email: string): string {
  return `login-risk:v2:account:${stableHash(email.trim().toLowerCase())}`;
}

export function deviceRiskKey(deviceId: string): string {
  return `login-risk:v2:device:${deviceId}`;
}

/**
 * How much delay the accumulated state earns.
 *
 * A failure is worth two attempts: it is evidence that credentials did not
 * match, which is the credential-stuffing shape, whereas a bare attempt is only
 * a request that was made.
 */
export function loginRiskLevel(state: {
  attempts: number;
  failures: number;
}): number {
  const extraAttempts =
    state.attempts - state.failures - LOGIN_RISK_FREE_ATTEMPTS;

  return state.failures * 2 + Math.max(0, extraAttempts);
}

/** 1s, 2s, 4s … capped. Level 0 waits for nothing. */
export function loginRiskDelayMs(level: number): number {
  if (level <= 0) return 0;

  return Math.min(
    LOGIN_RISK_BASE_DELAY_MS * 2 ** (level - 1),
    LOGIN_RISK_MAX_DELAY_MS
  );
}

export interface LoginRiskInput {
  email?: string | null;
  deviceId?: string | null;
  now?: number;
}

export interface LoginRiskDecision {
  allowed: boolean;
  /** Milliseconds the caller must wait before this attempt may proceed. */
  retryAfterMs: number;
  /** True when the store could not be consulted; the attempt was allowed. */
  degraded: boolean;
}

/**
 * Decide whether this sign-in attempt is allowed to proceed now.
 *
 * Reads account and device state, takes the sum of both as the evidence, and
 * compares the earned delay against the time since the last recorded attempt.
 * Never throws: a store failure allows the attempt.
 */
export async function evaluateLoginRisk({
  email,
  deviceId,
  now = Date.now(),
}: LoginRiskInput): Promise<LoginRiskDecision> {
  const accountKey = email?.trim() ? accountRiskKey(email) : null;
  const deviceKey = deviceId ? deviceRiskKey(deviceId) : null;

  try {
    const [account, device] = await Promise.all([
      accountKey ? store.read(accountKey) : Promise.resolve(null),
      deviceKey ? store.read(deviceKey) : Promise.resolve(null),
    ]);

    const accountState = normalizeState(account);
    const deviceState = normalizeState(device);

    const level = loginRiskLevel({
      attempts: accountState.attempts + deviceState.attempts,
      failures: accountState.failures + deviceState.failures,
    });

    const lastAttemptAt = Math.max(
      accountState.lastAttemptAt,
      deviceState.lastAttemptAt
    );

    const earned = loginRiskDelayMs(level);
    const retryAfterMs = Math.max(0, earned - (now - lastAttemptAt));

    return { allowed: retryAfterMs === 0, retryAfterMs, degraded: false };
  } catch (error) {
    riskLogger.warn("Login risk store unavailable; allowing the attempt.", {
      error: error instanceof Error ? error.message : String(error),
    });

    return { allowed: true, retryAfterMs: 0, degraded: true };
  }
}

/** Record one attempt (or failure) for every subject we can identify. */
async function record(input: LoginRiskInput, failed: boolean): Promise<void> {
  const { email, deviceId, now = Date.now() } = input;
  const keys = [
    email?.trim() ? accountRiskKey(email) : null,
    deviceId ? deviceRiskKey(deviceId) : null,
  ].filter((key): key is string => key !== null);

  // Both subjects bump in parallel: each is one atomic pipeline, so the whole
  // record costs a single round trip of wall time regardless of how many
  // subjects were identified.
  await Promise.all(
    keys.map((key) =>
      store
        .bump(key, { failed, now, ttlSeconds: WINDOW_SECONDS })
        .catch((error) => {
          // Counting is best effort: the next request re-reads from the store,
          // and losing one increment must not turn into a refused sign-in.
          riskLogger.warn("Could not record a login risk event.", {
            error: error instanceof Error ? error.message : String(error),
          });
        })
    )
  );
}

/** The attempt was allowed through, so it counts toward velocity. */
export async function recordLoginAttempt(input: LoginRiskInput): Promise<void> {
  await record(input, false);
}

/** The credentials were rejected; this weighs double. */
export async function recordLoginFailure(input: LoginRiskInput): Promise<void> {
  await record(input, true);
}

// ---------------------------------------------------------------------------
// Device cookie
// ---------------------------------------------------------------------------

/**
 * Signing key, derived from the existing session secret with its own context.
 *
 * A short or missing secret is a configuration error: issuing returns null and
 * verification returns null, so the gate degrades to "no device signal" instead
 * of either minting forgeable ids or breaking sign-in.
 */
function deviceSigningKey(): Buffer | null {
  const secret = process.env.MFA_SESSION_SECRET?.trim();

  if (!secret || secret.length < 32) return null;

  return crypto
    .createHmac("sha256", secret)
    .update(DEVICE_KEY_CONTEXT)
    .digest();
}

function signDevicePayload(payload: string): string | null {
  const key = deviceSigningKey();
  if (!key) return null;

  return crypto.createHmac("sha256", key).update(payload).digest("base64url");
}

/** A device id the server chooses, so a caller cannot pick its own bucket. */
export function issueDeviceId(): string {
  return crypto.randomUUID();
}

/** Sign a device id into a cookie value; null when the secret is unusable. */
export function createDeviceCookieValue(deviceId: string): string | null {
  const payload = `${DEVICE_TOKEN_VERSION}.${deviceId}`;
  const signature = signDevicePayload(payload);

  return signature ? `${payload}.${signature}` : null;
}

/**
 * Verify a device cookie and return its id.
 *
 * Null for anything malformed, tampered with or signed by another key, which
 * makes the caller mint a fresh id — the safe direction for a signal that only
 * ever adds delay.
 */
export function verifyDeviceCookie(
  token: string | null | undefined
): string | null {
  if (!token) return null;

  const parts = token.split(".");

  if (parts.length !== 3) return null;

  const [version, deviceId, signature] = parts;

  if (version !== DEVICE_TOKEN_VERSION) return null;

  // A uid-like uuid is the only shape this module ever signs.
  if (!deviceId || !/^[A-Za-z0-9-]{8,64}$/.test(deviceId)) return null;

  const expected = signDevicePayload(`${version}.${deviceId}`);

  if (!expected) return null;

  const left = Buffer.from(signature, "utf8");
  const right = Buffer.from(expected, "utf8");

  if (left.length !== right.length) return null;
  if (!crypto.timingSafeEqual(left, right)) return null;

  return deviceId;
}

/** Set-Cookie header for a freshly issued device id; null when unsigned. */
export function createDeviceCookie(deviceId: string): string | null {
  const value = createDeviceCookieValue(deviceId);

  if (!value) return null;

  return createSecureCookieHeader(LOGIN_DEVICE_COOKIE, value, {
    maxAge: LOGIN_DEVICE_TTL_SECONDS,
  });
}
