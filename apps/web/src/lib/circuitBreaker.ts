import { getSharedRedisClient } from "./redisRateLimiter";

/**
 * A small Redis-backed circuit breaker for outbound providers.
 *
 * Why: when WhatsApp (or any notification provider) is down, every send paid
 * the full request timeout before failing, and a burst of notifications held
 * function slots for that long each. After enough consecutive failures the
 * circuit opens and sends fail immediately for a cooldown window; the first
 * call after the window is the probe that decides whether to close again.
 *
 * Scope is deliberate: this guards *non-critical* outbound channels. Money
 * paths never go through it - a payment call must not be skipped because a
 * counter tripped; PayPal calls have their own idempotent retries.
 *
 * State lives in Redis so all instances see the same circuit. A Redis outage
 * fails open (circuit closed): the breaker degrades to today's behaviour -
 * every call tries and pays its own timeout - rather than blocking sends
 * because the counter is unreachable.
 */

const KEY_PREFIX = "circuit:";

export interface CircuitOptions {
  /** Consecutive failures that open the circuit. */
  failureThreshold: number;
  /** How long the circuit stays open before letting one probe through. */
  cooldownMs: number;
}

export const DEFAULT_CIRCUIT_OPTIONS: CircuitOptions = {
  failureThreshold: 5,
  cooldownMs: 60_000,
};

function failureKey(name: string): string {
  return `${KEY_PREFIX}${name}:failures`;
}

function openUntilKey(name: string): string {
  return `${KEY_PREFIX}${name}:openUntil`;
}

/**
 * Is a call through this circuit allowed right now?
 *
 * Open circuits reject until the cooldown elapses; the first caller past the
 * window gets through (half-open) and its outcome decides the next state.
 * Everything returns allowed when Redis is missing or fails.
 */
export async function isCircuitAllowing(name: string): Promise<boolean> {
  const client = getSharedRedisClient();
  if (!client) return true;

  try {
    const openUntil = await client.get<number>(openUntilKey(name));
    if (openUntil === null || openUntil === undefined) return true;
    return Date.now() >= Number(openUntil);
  } catch {
    return true;
  }
}

/** Record a failure; opens the circuit at the threshold. */
export async function recordCircuitFailure(
  name: string,
  options: CircuitOptions = DEFAULT_CIRCUIT_OPTIONS
): Promise<void> {
  const client = getSharedRedisClient();
  if (!client) return;

  try {
    const failures = await client.incr(failureKey(name));
    // Set the window when the counter is created rather than on every
    // failure: re-arming it each time turned a steady stream of isolated
    // failures into a stale trip. (Still two calls; a lost expire leaves one
    // over-long window but never breaks the fail-open contract.)
    if (Number(failures) === 1) {
      await client.expire(failureKey(name), 300);
    }
    if (Number(failures) >= options.failureThreshold) {
      await client.set(openUntilKey(name), Date.now() + options.cooldownMs, {
        px: options.cooldownMs,
      });
      await client.del(failureKey(name));
    }
  } catch {
    // Counter unavailable: stay open-loop (fail-open), as documented.
  }
}

/** Record a success; closes the circuit and clears the failure count. */
export async function recordCircuitSuccess(name: string): Promise<void> {
  const client = getSharedRedisClient();
  if (!client) return;

  try {
    await client.del(failureKey(name));
    await client.del(openUntilKey(name));
  } catch {
    // Best effort: a success is not worth failing a send over.
  }
}

/** Clear one circuit entirely - the operator reset after a fix. */
export async function resetCircuit(name: string): Promise<void> {
  const client = getSharedRedisClient();
  if (!client) return;

  try {
    await client.del(failureKey(name));
    await client.del(openUntilKey(name));
  } catch {
    // Same as above.
  }
}
