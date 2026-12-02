import "server-only";

import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { verifyTotp } from "@/lib/mfa";

/**
 * TOTP secrets, backup-code hashes and replay markers live here, not on
 * `users/{uid}`.
 *
 * `users/{uid}` is readable by its owner (firestore.rules) and is the document
 * the browser profile is built from. A TOTP secret on that document is therefore
 * a second factor an XSS could steal and use elsewhere; this collection has no
 * client rule, so only the Admin SDK can read it.
 */
export const USER_SECRETS_COLLECTION = "userSecrets";

export interface TotpSecrets {
  secret?: string;
  /** SHA-256 hashes of unused backup codes. */
  backupCodes?: string[];
  /** SHA-256 of the last accepted TOTP code, for replay refusal. */
  lastTotpCodeHash?: string;
  lastTotpVerifiedAt?: number;
  lastBackupCodeUsedAt?: number;
  /**
   * Failed TOTP verify attempts since the last success/reset. Enrollment
   * verification and the admin API gate share this budget so an account has one
   * guessing surface, not two.
   */
  verifyAttempts?: number;
  /** When the last failed attempt was seen; drives the lockout window. */
  lastVerifyAttemptAt?: number;
}

/** Failed TOTP attempts, per account, before verification locks. */
export const MAX_TOTP_VERIFY_ATTEMPTS = 5;

/** How long TOTP verification stays locked once the budget is spent. */
export const TOTP_VERIFY_LOCKOUT_MS = 15 * 60 * 1000;

/**
 * True while an account's TOTP failure budget is spent and the lockout window
 * has not elapsed. Enrollment verification and the admin API gate both consult
 * this, so a code refused by one is refused by the other.
 */
export function isTotpVerifyLocked(
  secrets: TotpSecrets,
  now = Date.now()
): boolean {
  return (
    (secrets.verifyAttempts ?? 0) >= MAX_TOTP_VERIFY_ATTEMPTS &&
    now - (secrets.lastVerifyAttemptAt ?? 0) < TOTP_VERIFY_LOCKOUT_MS
  );
}

/**
 * Failure count to store after this one.
 *
 * A lockout that has run its course starts a fresh budget. Carrying the spent
 * count forward would leave every later single failure above the maximum, so
 * one mistyped code would lock the account again for a full window: an expired
 * lockout would degrade to one attempt per 15 minutes instead of five.
 */
export function nextFailedAttempts(
  secrets: TotpSecrets,
  now = Date.now()
): number {
  const attempts = secrets.verifyAttempts ?? 0;
  const expired =
    attempts >= MAX_TOTP_VERIFY_ATTEMPTS && !isTotpVerifyLocked(secrets, now);

  return expired ? 1 : attempts + 1;
}

export function userSecretsRef(uid: string) {
  return adminDb.collection(USER_SECRETS_COLLECTION).doc(uid);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** Read only the fields this module understands, dropping anything else. */
export function parseTotpSecrets(value: unknown): TotpSecrets {
  if (typeof value !== "object" || value === null) return {};

  const record = value as Record<string, unknown>;
  const secret = nonEmptyString(record.secret);
  const backupCodes = Array.isArray(record.backupCodes)
    ? record.backupCodes.filter(
        (code): code is string => typeof code === "string" && code.length > 0
      )
    : undefined;
  const lastTotpCodeHash = nonEmptyString(record.lastTotpCodeHash);
  const lastTotpVerifiedAt = finiteNumber(record.lastTotpVerifiedAt);
  const lastBackupCodeUsedAt = finiteNumber(record.lastBackupCodeUsedAt);
  const verifyAttempts = finiteNumber(record.verifyAttempts);
  const lastVerifyAttemptAt = finiteNumber(record.lastVerifyAttemptAt);

  return {
    ...(secret ? { secret } : {}),
    ...(backupCodes ? { backupCodes } : {}),
    ...(lastTotpCodeHash ? { lastTotpCodeHash } : {}),
    ...(lastTotpVerifiedAt !== undefined ? { lastTotpVerifiedAt } : {}),
    ...(lastBackupCodeUsedAt !== undefined ? { lastBackupCodeUsedAt } : {}),
    ...(verifyAttempts !== undefined ? { verifyAttempts } : {}),
    ...(lastVerifyAttemptAt !== undefined ? { lastVerifyAttemptAt } : {}),
  };
}

export type TotpAttemptOutcome = "verified" | "invalid" | "locked";

/**
 * Verify a TOTP code under the account's failure budget.
 *
 * The read, the decision and the write happen in one transaction on purpose.
 * Counting after the fact (read, verify, then increment) let a burst of
 * concurrent requests all verify against the same pre-increment count: N
 * parallel guesses reached the secret while the stored total stopped at five.
 * Firestore retries a conflicting transaction, so the retry sees the attempts
 * the other request recorded and the budget is spent in order.
 *
 * Codes get ±1 step (30s) of tolerance for clock drift, on top of the 6-digit
 * space. This is the one place a code is checked against the budget: enrollment,
 * the admin gate and backup-code handling all go through it, so a code refused
 * by one is refused by the others.
 */
export async function verifyTotpAttempt(
  uid: string,
  code: string
): Promise<TotpAttemptOutcome> {
  return adminDb.runTransaction(async (transaction) => {
    const ref = userSecretsRef(uid);
    const snapshot = await transaction.get(ref);
    const secrets = parseTotpSecrets(snapshot.data()?.totp);

    // Nothing enrolled, so there is no code to check. Callers that need the
    // response time to look the same compare against a decoy instead.
    if (!secrets.secret) return "invalid";

    const now = Date.now();

    if (isTotpVerifyLocked(secrets, now)) return "locked";

    if (verifyTotp(secrets.secret, code, 1)) {
      if ((secrets.verifyAttempts ?? 0) > 0) {
        // One write, only when there is something to clear.
        transaction.set(
          ref,
          {
            "totp.verifyAttempts": 0,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      return "verified";
    }

    transaction.set(
      ref,
      {
        "totp.verifyAttempts": nextFailedAttempts(secrets, now),
        "totp.lastVerifyAttemptAt": now,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return "invalid";
  });
}

/** Extract a legacy `users/{uid}.mfa.totp` record using the same allowlist. */
export function legacyTotpSecrets(profileMfa: unknown): TotpSecrets | null {
  if (typeof profileMfa !== "object" || profileMfa === null) return null;

  const totp = (profileMfa as Record<string, unknown>).totp;
  if (typeof totp !== "object" || totp === null) return null;

  const secrets = parseTotpSecrets(totp);
  return Object.keys(secrets).length > 0 ? secrets : null;
}

const LEGACY_FIELDS = [
  "mfa.totp.secret",
  "mfa.totp.backupCodes",
  "mfa.totp.lastTotpCodeHash",
  "mfa.totp.lastTotpVerifiedAt",
  "mfa.totp.lastBackupCodeUsedAt",
] as const;

function legacyDeletes() {
  return Object.fromEntries(
    LEGACY_FIELDS.map((field) => [field, FieldValue.delete()])
  );
}

/**
 * Load the secret record for an account.
 *
 * Deployments before this collection stored the same fields on the profile. A
 * profile that still carries them is migrated on first use: the secret is copied
 * into `userSecrets/{uid}` and removed from `users/{uid}` in one transaction, so
 * a concurrent request cannot see the secret in neither place. The public
 * `mfa.totp.enabled` flag stays on the profile for the admin list and for the
 * browser's own status display.
 */
export async function loadTotpSecrets(
  uid: string,
  profileMfa?: unknown
): Promise<TotpSecrets> {
  const secretRef = userSecretsRef(uid);
  const snapshot = await secretRef.get();
  const legacy = legacyTotpSecrets(profileMfa);

  if (snapshot.exists) {
    // A document written before the cutover can still carry a copy. Remove it
    // rather than leaving a readable secret behind.
    if (legacy) {
      await adminDb.collection("users").doc(uid).update(legacyDeletes());
    }
    return parseTotpSecrets(snapshot.data()?.totp);
  }

  if (!legacy) return {};

  await adminDb.runTransaction(async (transaction) => {
    const [currentSecret, currentProfile] = await Promise.all([
      transaction.get(secretRef),
      transaction.get(adminDb.collection("users").doc(uid)),
    ]);

    // Another request migrated or re-enrolled while this one was reading. Its
    // write wins; this transaction only clears the leftover copy.
    if (currentSecret.exists) {
      if (legacyTotpSecrets(currentProfile.data()?.mfa)) {
        transaction.update(
          adminDb.collection("users").doc(uid),
          legacyDeletes()
        );
      }
      return;
    }

    const freshLegacy = legacyTotpSecrets(currentProfile.data()?.mfa);
    if (!freshLegacy) return;

    transaction.set(secretRef, {
      totp: freshLegacy,
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.update(adminDb.collection("users").doc(uid), legacyDeletes());
  });

  const migrated = await secretRef.get();
  return migrated.exists ? parseTotpSecrets(migrated.data()?.totp) : legacy;
}
