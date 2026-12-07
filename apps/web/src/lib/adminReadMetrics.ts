/**
 * Sampled Firestore read counter for the admin list routes — SERVER ONLY.
 *
 * Why this exists: the admin console lists are the most expensive read paths in
 * the app (100 documents per page by default, 200 at the cap, plus chunked
 * wallet `in` queries on the customers page), and whether a cache is worth its
 * invalidation risk is a volume question that reading the code cannot answer.
 * This records the volume so the decision can be made from counters instead of
 * read budgets.
 *
 * Off by default. With `ADMIN_READ_METRICS` unset, `recordAdminRead()` returns
 * before creating a Redis client, reading the sample rate or doing any I/O.
 *
 * What is stored: aggregate numbers only, one Redis hash per route per UTC day.
 * No admin uid, no customer id, no document ids, no filter values — the
 * counters answer "how many documents does this list read per day" and nothing
 * about who read them.
 *
 * Sampling: a request is recorded with probability
 * `ADMIN_READ_METRICS_SAMPLE_RATE` (default 0.1). The request counter is
 * therefore an estimate — scale it by `1 / rate` for total volume — while the
 * documents-per-request ratio is unbiased as long as sampling is independent of
 * page size.
 *
 * Reading the counters: `HGETALL shipin:admin-read:{YYYY-MM-DD}:{route}` from
 * the Upstash console (or `redis-cli -u $UPSTASH_REDIS_URL`). Each hash holds
 * `requests`, `docs` and `limit` (the sum of requested page sizes). Keys expire
 * after 14 days.
 *
 * Failure policy: fail-open and silent-to-the-caller. Metrics must never turn a
 * working admin page into a 500, so a Redis outage is logged and swallowed.
 *
 * Misconfiguration is the one case that is not silent: `ADMIN_READ_METRICS=1`
 * with Upstash unset would otherwise collect nothing and look identical to "no
 * traffic yet" in the report, so the first attempt logs one warning naming the
 * missing variable. The flag is per process, so a busy isolate does not repeat
 * it on every page load; a cold start may warn once again.
 */

import "server-only";

import { Redis } from "@upstash/redis";

import { serverEnv } from "@/config/env";
import { childLogger } from "@/lib/logger";

export const ADMIN_READ_METRICS_ENV = "ADMIN_READ_METRICS";
export const ADMIN_READ_METRICS_SAMPLE_ENV = "ADMIN_READ_METRICS_SAMPLE_RATE";

/** `shipin:admin-read:{YYYY-MM-DD}:{route}` */
export const ADMIN_READ_METRICS_KEY_PREFIX = "shipin:admin-read:";

/** Two weeks of daily hashes is enough to see a trend without accumulating. */
export const ADMIN_READ_METRICS_TTL_SECONDS = 14 * 24 * 60 * 60;

/** Fraction of requests recorded when the flag is on and no rate is set. */
export const DEFAULT_ADMIN_READ_SAMPLE_RATE = 0.1;

export type AdminReadRoute = "requests" | "customers" | "users";

export interface AdminReadSample {
  route: AdminReadRoute;
  /** Documents Firestore returned for this page. */
  docsRead: number;
  /** Page size that was requested, for a docs-per-request ratio. */
  limit: number;
}

export interface AdminReadRecordOptions {
  /** Injectable for tests; defaults to `Math.random`. */
  random?: () => number;
  /** Injectable for tests; defaults to now. */
  now?: Date;
}

let client: Redis | null = null;

/** One warning per process, not one per admin page load. */
let warnedMissingStore = false;

/**
 * Read the Upstash settings, naming whatever is unusable.
 *
 * A non-https URL counts as missing: the REST client would fail on it, and
 * failing at the first request with no explanation is what this warning exists
 * to prevent.
 */
function upstashConfig():
  { ok: true; url: string; token: string } | { ok: false; missing: string[] } {
  const url = serverEnv.UPSTASH_REDIS_REST_URL;
  const token = serverEnv.UPSTASH_REDIS_REST_TOKEN;
  const missing: string[] = [];

  if (typeof url !== "string" || !url.startsWith("https://")) {
    missing.push("UPSTASH_REDIS_REST_URL");
  }
  if (!token) missing.push("UPSTASH_REDIS_REST_TOKEN");

  if (missing.length > 0) return { ok: false, missing };

  return { ok: true, url: url as string, token: token as string };
}

/**
 * Lazily created so importing this module never validates env at module load,
 * and never holds a client when the flag is off.
 */
function getRedis(): Redis | null {
  if (client) return client;

  const config = upstashConfig();
  if (!config.ok) return null;

  client = new Redis({ url: config.url, token: config.token });
  return client;
}

/**
 * Tell the operator the counter is on but has nowhere to write — once.
 *
 * Without this, the daily hashes simply never appear, which is
 * indistinguishable from "the admin console is not used".
 */
function warnMissingStoreOnce(): void {
  if (warnedMissingStore) return;
  warnedMissingStore = true;

  const config = upstashConfig();

  childLogger({ service: "admin-read-metrics" }).warn(
    "Admin read metrics are enabled but Upstash is not configured; no read counters are being recorded",
    { missing: config.ok ? [] : config.missing }
  );
}

/** True only when an operator explicitly turned the counter on. */
export function isAdminReadMetricsEnabled(): boolean {
  return process.env[ADMIN_READ_METRICS_ENV] === "1";
}

/**
 * The fraction of requests to record, clamped to 0..1.
 *
 * An unreadable value falls back to the default rather than to 1: a typo in the
 * rate must not quietly turn a sampled counter into a Redis write on every
 * admin page load.
 */
export function adminReadSampleRate(): number {
  const raw = process.env[ADMIN_READ_METRICS_SAMPLE_ENV]?.trim();
  if (!raw) return DEFAULT_ADMIN_READ_SAMPLE_RATE;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_ADMIN_READ_SAMPLE_RATE;

  return Math.min(1, Math.max(0, parsed));
}

/** The daily hash key for one route. Exported so operators can find it. */
export function adminReadMetricsKey(
  route: AdminReadRoute,
  now: Date = new Date()
): string {
  return `${ADMIN_READ_METRICS_KEY_PREFIX}${now.toISOString().slice(0, 10)}:${route}`;
}

/** Firestore counts are non-negative integers; anything else is not a count. */
function toCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/**
 * Record one admin list read.
 *
 * Never throws and never rejects: the caller is a page handler, and a metrics
 * failure must not fail the page. Awaiting is deliberate — a serverless
 * invocation can end before background work completes — but the work is one
 * pipeline round trip and only happens on sampled, enabled requests.
 */
export async function recordAdminRead(
  sample: AdminReadSample,
  options: AdminReadRecordOptions = {}
): Promise<void> {
  if (!isAdminReadMetricsEnabled()) return;

  // Checked before sampling on purpose: a missing store is a configuration
  // fault, not a random draw, and the operator should see it on the first admin
  // page view rather than after ~10 attempts at the default rate.
  const redis = getRedis();
  if (!redis) {
    warnMissingStoreOnce();
    return;
  }

  const rate = adminReadSampleRate();
  if (rate <= 0) return;

  const random = options.random ?? Math.random;
  if (rate < 1 && random() >= rate) return;

  const key = adminReadMetricsKey(sample.route, options.now);

  try {
    const pipeline = redis.pipeline();
    pipeline.hincrby(key, "requests", 1);
    pipeline.hincrby(key, "docs", toCount(sample.docsRead));
    pipeline.hincrby(key, "limit", toCount(sample.limit));
    pipeline.expire(key, ADMIN_READ_METRICS_TTL_SECONDS);
    await pipeline.exec();
  } catch (error) {
    childLogger({ service: "admin-read-metrics" }).warn(
      "Admin read metrics could not be recorded",
      {
        route: sample.route,
        error: error instanceof Error ? error.message : "unknown",
      }
    );
  }
}
