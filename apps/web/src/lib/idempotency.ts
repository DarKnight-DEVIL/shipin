/**
 * Server-side idempotency for money-moving writes — SERVER ONLY.
 *
 * `apiFetch` replays a write only when the caller supplied an idempotency key.
 * That is safe exactly when the route honours the key: a replay has to return
 * the first attempt's result instead of performing the write again. This module
 * is that half of the contract.
 *
 * The store is Redis when a shared store is configured (a single round trip,
 * and the same answer from every instance), and Redis is the only store: the
 * record carries its own `expiresAt` and a TTL on the key, so there is no
 * second copy to keep in sync. Keys are scoped per user, so one customer
 * cannot replay another's response by guessing a key, and per route (`scope`),
 * so the same key on two endpoints cannot collide.
 *
 * Failure policy is deliberately fail-open *for the write*: if the store is
 * unreachable, the request proceeds and no record is kept. Every route that
 * uses this also has a stronger guarantee in its own transaction (wallet
 * payment refuses a request that is already paid), so the idempotency record
 * improves the response the client sees — it is not the only thing standing
 * between a retry and a double charge.
 */

import "server-only";

import crypto from "crypto";

import { Redis } from "@upstash/redis";

import { serverEnv } from "@/config/env";

export const IDEMPOTENCY_HEADER = "idempotency-key";

/** How long a completed response can be replayed. */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

const REDIS_PREFIX = "shipin:idempotency:";

let redisClient: Redis | null | undefined;

/** The shared store, or null when it is not configured. */
function getRedis(): Redis | null {
  if (redisClient !== undefined) return redisClient;

  const url = serverEnv.UPSTASH_REDIS_REST_URL;
  const token = serverEnv.UPSTASH_REDIS_REST_TOKEN;

  let valid = false;
  if (url) {
    try {
      valid = new URL(url).protocol === "https:";
    } catch {
      valid = false;
    }
  }

  redisClient =
    valid && token ? new Redis({ url: url as string, token }) : null;
  return redisClient;
}

function redisKey(uid: string, scope: string, key: string): string {
  return `${REDIS_PREFIX}${documentId(uid, scope, key)}`;
}
export interface IdempotentResponse {
  status: number;
  body: unknown;
  /** Set when reading from the shared store; absent on a freshly built record. */
  expiresAt?: number;
}

/**
 * The key on this request, or null.
 *
 * An absent or malformed key means "not idempotent": the caller must not retry,
 * and nothing is recorded. Silently ignoring a malformed key is safer than
 * rejecting the write, which would turn a header typo into a failed payment.
 */
export function readIdempotencyKey(request: Request): string | null {
  const raw = request.headers.get(IDEMPOTENCY_HEADER)?.trim();

  if (!raw) return null;
  /*
   * The character set is deliberately permissive (`_` included) and must not
   * be tightened: the key is an input to `documentId()` below, which hashes
   * it to SHA-256 hex before it ever reaches Redis or a Firestore document
   * ID, so the charset has no downstream effect — while narrowing it would
   * reclassify previously-accepted keys as malformed, which here means
   * silently dropping their replay protection.
   */
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(raw)) return null;

  return raw;
}

function documentId(uid: string, scope: string, key: string): string {
  return crypto
    .createHash("sha256")
    .update(`${uid}:${scope}:${key}`, "utf8")
    .digest("hex");
}

/**
 * The response recorded for this key, or null when there is none (or the record
 * has expired). Never throws: a store failure must not block a real payment.
 */
export async function readIdempotentResponse({
  uid,
  scope,
  key,
}: {
  uid: string;
  scope: string;
  key: string;
}): Promise<IdempotentResponse | null> {
  const redis = getRedis();

  if (redis) {
    try {
      const stored = await redis.get<IdempotentResponse | string>(
        redisKey(uid, scope, key)
      );
      const parsed =
        typeof stored === "string"
          ? (JSON.parse(stored) as IdempotentResponse)
          : stored;

      if (
        parsed &&
        typeof parsed.status === "number" &&
        typeof parsed.expiresAt === "number" &&
        parsed.expiresAt > Date.now()
      ) {
        return { status: parsed.status, body: parsed.body };
      }
      if (parsed) return null;
    } catch (error) {
      // A read failure only costs this request its replay: the route's own
      // transaction still refuses a duplicate write.
      console.error("[idempotency] Could not read the shared store:", error);
    }
  }

  // No fallback store: with Redis unconfigured or unreachable there is no
  // record to replay, so the caller proceeds without one.
  return null;
}

/** How long one in-flight attempt owns the key before a retry may proceed. */
const CLAIM_TTL_SECONDS = 60;

export type IdempotencyClaim =
  | { kind: "replay"; response: IdempotentResponse }
  | {
      kind: "claimed";
      /**
       * The value this attempt wrote to the lock key. Hand it back to
       * `releaseIdempotentClaim` if the attempt fails: the release compares it,
       * so an attempt whose lease already expired cannot delete the claim of
       * the attempt that took over.
       *
       * Absent when there is no shared store (fail-open): there is no claim to
       * release in that case.
       */
      token?: string;
    }
  | { kind: "in_progress" };

/**
 * Claim the key before writing, so two concurrent duplicates cannot both miss
 * the record and both create.
 *
 * A read followed by a write is not atomic: both requests can see no record,
 * then both write. The claim is a `SET NX` on a short-lived lock key, so exactly
 * one caller proceeds. The loser re-reads once (the winner may have finished
 * already) and otherwise reports `in_progress` for the client to retry.
 *
 * A missing or unreachable store leaves the write to its own transaction, the
 * same fail-open policy as the rest of this module.
 */
export async function claimIdempotentRequest({
  uid,
  scope,
  key,
}: {
  uid: string;
  scope: string;
  key: string;
}): Promise<IdempotencyClaim> {
  const prior = await readIdempotentResponse({ uid, scope, key });
  if (prior) return { kind: "replay", response: prior };

  const redis = getRedis();
  if (!redis) return { kind: "claimed" };

  try {
    const token = crypto.randomUUID();
    const acquired = await redis.set(
      `${redisKey(uid, scope, key)}:claim`,
      token,
      { nx: true, ex: CLAIM_TTL_SECONDS }
    );

    if (acquired) return { kind: "claimed", token };

    const raced = await readIdempotentResponse({ uid, scope, key });
    if (raced) return { kind: "replay", response: raced };

    return { kind: "in_progress" };
  } catch (error) {
    console.error("[idempotency] Could not claim the shared key:", error);
    return { kind: "claimed" };
  }
}

/**
 * Give a claim back after the attempt it guarded failed.
 *
 * The claim exists to stop concurrent duplicates, not to punish a retry: once
 * the attempt is over, a client retrying within the 60s lease must be answered
 * with that attempt's real outcome instead of `in_progress`. Without this, a
 * failed payment turned every immediate retry into a 409 for work nobody was
 * doing any more.
 *
 * Compare-and-delete, not DEL: a slow attempt that has already lost its lease
 * to a takeover must not release the new owner's claim. Never throws — a
 * failed release leaves the claim to expire, which is the old behaviour and
 * cannot fail the response the caller already earned.
 */
export async function releaseIdempotentClaim({
  uid,
  scope,
  key,
  token,
}: {
  uid: string;
  scope: string;
  key: string;
  token?: string;
}): Promise<void> {
  if (!token) return;

  const redis = getRedis();
  if (!redis) return;

  try {
    await redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      [`${redisKey(uid, scope, key)}:claim`],
      [token]
    );
  } catch (error) {
    console.error("[idempotency] Could not release the claim:", error);
  }
}

/**
 * Record a completed response for replay. Best-effort: a failure is logged and
 * the caller still returns its response, because the write already happened.
 */
export async function rememberIdempotentResponse(
  {
    uid,
    scope,
    key,
  }: {
    uid: string;
    scope: string;
    key: string;
  },
  response: IdempotentResponse
): Promise<void> {
  const record = {
    uid,
    scope,
    status: response.status,
    body: response.body,
    createdAt: Date.now(),
    expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
  };

  const redis = getRedis();
  if (redis) {
    try {
      await redis.set(redisKey(uid, scope, key), JSON.stringify(record), {
        ex: Math.floor(IDEMPOTENCY_TTL_MS / 1000),
      });
    } catch (error) {
      console.error(
        "[idempotency] Could not store the response in the shared store:",
        error
      );
    }
  }
}
