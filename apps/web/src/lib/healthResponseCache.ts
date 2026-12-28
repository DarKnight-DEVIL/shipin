/**
 * Short in-memory cache for `/api/health`.
 *
 * Uptime monitors poll the probe every minute and traffic spikes wake many
 * requests at once; each uncached call performs several Upstash reads
 * (limiter error hashes) plus a Firestore heartbeat read. A 15-second TTL
 * keeps a burst inside a single gather while staying well under the monitor's
 * interval, so a state change is still visible almost immediately.
 *
 * Per-isolate by design: Workers has no shared memory across isolates, and
 * a slightly stale probe is acceptable where a global cache would add a new
 * dependency.
 */
export const HEALTH_CACHE_TTL_MS = 15_000;

interface HealthCacheEntry {
  body: string;
  expiresAt: number;
}

let entry: HealthCacheEntry | null = null;

/** The cached JSON body while it is fresh, or null when it must be rebuilt. */
export function getCachedHealthResponse(
  now: number = Date.now()
): string | null {
  if (entry && entry.expiresAt > now) return entry.body;
  return null;
}

/** Cache one rendered health body for `ttlMs` milliseconds. */
export function setCachedHealthResponse(
  body: string,
  ttlMs: number = HEALTH_CACHE_TTL_MS,
  now: number = Date.now()
): void {
  entry = { body, expiresAt: now + ttlMs };
}

/** Test hook: forget the cached response. */
export function clearHealthResponseCacheForTests(): void {
  entry = null;
}
