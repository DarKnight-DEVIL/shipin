/**
 * Attempt budget for the current-password re-check in POST /api/user/password.
 *
 * That route is a password oracle for the signed-in account: a stolen ID token
 * is enough to try a guess, and a hit turns temporary token theft into a
 * durable credential. The global limiter counts per address, so it does not
 * bound guesses spread across addresses.
 *
 * The counters live on `userSecrets/{uid}` — the server-only collection that
 * already holds TOTP secrets — under `passwordChange`. The field is additive:
 * `loadTotpSecrets` reads only `totp`, so this neither collides with nor
 * migrates that record, and the document has no client rule.
 *
 * The budget is reserved *before* the password is checked, in a transaction.
 * Checking and then counting would let N parallel requests all observe "not
 * locked" and each get a try; the reservation is what makes the cap real. Five
 * failures lock the check for fifteen minutes, the same budget TOTP enrolment
 * uses. Once the window has elapsed the next failure starts a fresh budget,
 * rather than leaving the account one guess per window forever.
 */

import "server-only";

import { adminDb } from "@/lib/firebaseAdmin";
import { userSecretsRef } from "@/lib/mfaSecrets";

export const MAX_CURRENT_PASSWORD_ATTEMPTS = 5;
export const CURRENT_PASSWORD_LOCKOUT_MS = 15 * 60 * 1000;

const FIELD = "passwordChange";

export type AttemptReservation =
  | { allowed: true; attempts: number }
  | { allowed: false; retryAfterMs: number };

interface StoredAttempts {
  attempts: number;
  lastAttemptAt: number | null;
}

function readStored(value: unknown): StoredAttempts {
  if (typeof value !== "object" || value === null) {
    return { attempts: 0, lastAttemptAt: null };
  }

  const record = value as Record<string, unknown>;
  const attempts =
    typeof record.attempts === "number" && Number.isFinite(record.attempts)
      ? Math.max(0, Math.floor(record.attempts))
      : 0;
  const lastAttemptAt =
    typeof record.lastAttemptAt === "number" &&
    Number.isFinite(record.lastAttemptAt)
      ? record.lastAttemptAt
      : null;

  return { attempts, lastAttemptAt };
}

/** Milliseconds left on the lockout, or 0 when the check may proceed. */
function lockoutRemaining(stored: StoredAttempts, now: number): number {
  if (stored.attempts < MAX_CURRENT_PASSWORD_ATTEMPTS) return 0;
  if (stored.lastAttemptAt === null) return 0;

  const elapsed = now - stored.lastAttemptAt;
  if (elapsed >= CURRENT_PASSWORD_LOCKOUT_MS) return 0;

  return CURRENT_PASSWORD_LOCKOUT_MS - elapsed;
}

/**
 * Take one attempt from the account's budget.
 *
 * Called before the password is verified. A refusal means the caller must not
 * contact Identity Toolkit at all; the work is already spent.
 */
export async function reserveCurrentPasswordAttempt(
  uid: string,
  now: number = Date.now()
): Promise<AttemptReservation> {
  const ref = userSecretsRef(uid);

  return adminDb.runTransaction<AttemptReservation>(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.data() as Record<string, unknown> | undefined;
    const stored = readStored(data?.[FIELD]);

    const retryAfterMs = lockoutRemaining(stored, now);

    if (retryAfterMs > 0) {
      return { allowed: false, retryAfterMs };
    }

    // The window has elapsed (or this is a fresh burst): start over at one.
    const attempts =
      stored.attempts >= MAX_CURRENT_PASSWORD_ATTEMPTS
        ? 1
        : stored.attempts + 1;

    transaction.set(
      ref,
      { [FIELD]: { attempts, lastAttemptAt: now } },
      { merge: true }
    );

    return { allowed: true, attempts };
  });
}

/** The password was correct: the budget starts again. */
export async function clearCurrentPasswordAttempts(uid: string): Promise<void> {
  await userSecretsRef(uid).set(
    { [FIELD]: { attempts: 0, lastAttemptAt: null } },
    { merge: true }
  );
}

/**
 * Give back a reservation whose password was never judged — the verification
 * call failed at the transport layer (timeout, DNS, TLS). Counting those would
 * let an Identity Toolkit outage lock a customer out of their own account.
 */
export async function refundCurrentPasswordAttempt(uid: string): Promise<void> {
  const ref = userSecretsRef(uid);

  await adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.data() as Record<string, unknown> | undefined;
    const stored = readStored(data?.[FIELD]);

    transaction.set(
      ref,
      {
        [FIELD]: {
          attempts: Math.max(0, stored.attempts - 1),
          lastAttemptAt: stored.lastAttemptAt,
        },
      },
      { merge: true }
    );
  });
}
