import { getSharedRedisClient } from "./redisRateLimiter";

/**
 * Runtime feature flags with an emergency kill switch.
 *
 * The gap this closes: every behaviour change was a deploy. A broken
 * notification channel or a mistyped broadcast audience needed a Vercel
 * rollback; now an admin turns the surface off in seconds and back on after
 * the fix, without shipping anything.
 *
 * Two layers, most specific wins:
 *   1. runtime switch  - Redis key `featureflags:<name>`; set by the admin
 *      route. No TTL on purpose: a kill switch outlives cache expiry, and the
 *      only way out is a deliberate toggle back.
 *   2. env default     - `FEATURE_FLAG_<UPPER_SNAKE>=off` pins a flag for a
 *      deployment (preview environments, staged rollouts).
 *
 * Failure behaviour is fail-open to the env default: if Redis is down the
 * flag system must not take product surfaces down with it. A kill switch
 * that cannot reach Redis cannot be *turned off* during that same outage -
 * that is the documented trade (the MFA denylist chose fail-closed because a
 * revoked session is a security promise; a flag is not).
 *
 * Reads are cached in-process for FLAG_CACHE_TTL_MS so a hot notification
 * path does not pay a Redis round trip per call. The cache makes a toggle
 * effective within that window, not instantly - fine for an emergency
 * switch, and the admin route says so in its response.
 */

/** The flags that exist. A flag not in this record does not resolve. */
export const FEATURE_FLAGS = [
  /** The admin broadcast fan-out. Off stops new broadcasts; nothing else. */
  "adminBroadcast",
  /** The WhatsApp notification channel. Off skips the channel; email still goes. */
  "whatsappNotifications",
] as const;

export type FeatureFlag = (typeof FEATURE_FLAGS)[number];

export const FLAG_REDIS_PREFIX = "featureflags:";
export const FLAG_CACHE_TTL_MS = 30_000;

/** The env variable name for a flag: FEATURE_FLAG_ADMIN_BROADCAST. */
export function flagEnvName(flag: FeatureFlag): string {
  return `FEATURE_FLAG_${flag.replace(/([A-Z])/g, "_$1").toUpperCase()}`;
}

function envDefault(flag: FeatureFlag): boolean {
  const raw = process.env[flagEnvName(flag)];
  return !(raw && raw.trim().toLowerCase() === "off");
}

/** Where the current answer came from - the admin list shows it. */
export type FlagSource = "runtime-switch" | "env-default" | "default";

export interface FlagState {
  flag: FeatureFlag;
  enabled: boolean;
  source: FlagSource;
}

// --- in-process cache of the Redis switch ---

const switchCache = new Map<FeatureFlag, { value: boolean; readAt: number }>();

function readCachedSwitch(flag: FeatureFlag): boolean | null {
  const hit = switchCache.get(flag);
  if (hit && Date.now() - hit.readAt < FLAG_CACHE_TTL_MS) return hit.value;
  return null;
}

function writeCachedSwitch(flag: FeatureFlag, value: boolean): void {
  switchCache.set(flag, { value, readAt: Date.now() });
}

export function clearFlagCacheForTests(): void {
  switchCache.clear();
}

/** The runtime switch value from Redis, or null when unset/unreachable. */
async function readRuntimeSwitch(flag: FeatureFlag): Promise<boolean | null> {
  const cached = readCachedSwitch(flag);
  if (cached !== null) return cached;

  const client = getSharedRedisClient();
  if (!client) return null;

  try {
    const raw = await client.get<string>(`${FLAG_REDIS_PREFIX}${flag}`);
    if (raw !== null && raw !== undefined) {
      // Allow-list, fail closed: only an explicit "on" enables a surface. A
      // typo like "false" or "0" in Redis must not silently re-enable it.
      const value = String(raw).trim().toLowerCase() === "on";
      writeCachedSwitch(flag, value);
      return value;
    }
  } catch {
    // Redis unreachable: fail open to the env default (documented above).
    return null;
  }
  return null;
}

/**
 * Is the flag on? The single read-side entry point.
 *
 * Order: runtime switch (Redis, cached) → env default → registry default on.
 */
export async function isFeatureEnabled(flag: FeatureFlag): Promise<boolean> {
  const runtime = await readRuntimeSwitch(flag);
  if (runtime !== null) return runtime;
  return envDefault(flag);
}

/** All flag states for the admin list. Reads Redis once per flag (cached). */
export async function getFeatureFlagStates(): Promise<FlagState[]> {
  const states: FlagState[] = [];
  for (const flag of FEATURE_FLAGS) {
    const runtime = await readRuntimeSwitch(flag);
    states.push(
      runtime !== null
        ? { flag, enabled: runtime, source: "runtime-switch" }
        : process.env[flagEnvName(flag)]
          ? {
              flag,
              enabled: envDefault(flag),
              source: "env-default",
            }
          : { flag, enabled: true, source: "default" }
    );
  }
  return states;
}

/**
 * Set the runtime switch. `enabled: true` clears the override entirely (back
 * to the env default); `enabled: false` writes the kill switch ("off"). The
 * reader enables only on an explicit "on", so any other stored value fails closed.
 *
 * Returns the state as Redis now holds it.
 */
export async function setRuntimeFlag(
  flag: FeatureFlag,
  enabled: boolean
): Promise<FlagState> {
  const client = getSharedRedisClient();
  if (!client) {
    throw new Error(
      "Redis is not configured; runtime feature flags are unavailable. Set FEATURE_FLAG_* env defaults instead."
    );
  }

  if (enabled) {
    await client.del(`${FLAG_REDIS_PREFIX}${flag}`);
  } else {
    await client.set(`${FLAG_REDIS_PREFIX}${flag}`, "off");
  }

  // The writer must not read its own stale cache for the next TTL window.
  switchCache.delete(flag);

  const runtime = await readRuntimeSwitch(flag);
  return {
    flag,
    enabled: runtime !== null ? runtime : envDefault(flag),
    source: runtime !== null ? "runtime-switch" : "env-default",
  };
}
