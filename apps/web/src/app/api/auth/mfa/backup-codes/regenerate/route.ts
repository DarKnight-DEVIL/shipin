import { NextRequest, NextResponse } from "next/server";
import { withErrorHandler } from "@/utils/errors";

import { adminDb } from "@/lib/firebaseAdmin";
import { FieldValue } from "firebase-admin/firestore";
import { requireAuthWithProfile } from "@/lib/auth";
import { generateBackupCodes, hashBackupCode } from "@/lib/mfa";
import {
  loadTotpSecrets,
  userSecretsRef,
  verifyTotpAttempt,
} from "@/lib/mfaSecrets";
import {
  readAndValidateBody,
  regenerateBackupCodesBodySchema,
} from "@/lib/validation";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/auth/mfa/backup-codes/regenerate
 *
 * Generate new backup codes (invalidates old ones).
 * Requires admin authentication and TOTP verification.
 */
export const POST = withErrorHandler(async (request: NextRequest) => {
  const auth = await requireAuthWithProfile(request);
  if (auth instanceof NextResponse) return auth;

  const parsed = await readAndValidateBody(
    request,
    regenerateBackupCodesBodySchema
  );

  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid TOTP code.",
        code: "INVALID_TOTP_CODE",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  const { totpCode } = parsed.data;

  const userSnapshot = await adminDb
    .collection("users")
    .doc(auth.profile.uid)
    .get();
  if (!userSnapshot.exists) {
    return NextResponse.json(
      {
        success: false,
        error: "User not found.",
        code: "USER_PROFILE_NOT_FOUND",
      },
      { status: 404, headers: NO_STORE }
    );
  }

  const userData = userSnapshot.data();
  const secrets = await loadTotpSecrets(auth.profile.uid, userData?.mfa);
  const totpSecret = secrets.secret;
  const totpEnabled = userData?.mfa?.totp?.enabled === true;

  if (!totpEnabled || !totpSecret) {
    return NextResponse.json(
      { success: false, error: "TOTP not enabled.", code: "TOTP_NOT_SETUP" },
      { status: 400, headers: NO_STORE }
    );
  }

  // Verify TOTP before regenerating backup codes — through the same shared
  // per-account budget the enrollment verify route and the admin gate use, so
  // a valid ID token cannot guess codes here freely: five failures lock TOTP
  // for 15 minutes, a success clears the count.
  const outcome = await verifyTotpAttempt(auth.profile.uid, totpCode);

  if (outcome === "locked") {
    return NextResponse.json(
      {
        success: false,
        error: "Too many failed attempts. Try again in 15 minutes.",
        code: "TOTP_VERIFY_LOCKED",
      },
      { status: 429, headers: NO_STORE }
    );
  }

  if (outcome === "invalid") {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid TOTP code.",
        code: "INVALID_TOTP_CODE",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  // Generate new backup codes
  const backupCodes = generateBackupCodes(10);
  const hashedBackupCodes = backupCodes.map(hashBackupCode);

  await userSecretsRef(auth.profile.uid).update({
    "totp.backupCodes": hashedBackupCodes,
    updatedAt: FieldValue.serverTimestamp(),
  });

  return NextResponse.json(
    {
      success: true,
      backupCodes,
      message:
        "New backup codes generated. Store them securely - old codes are now invalid.",
    },
    { status: 200, headers: NO_STORE }
  );
});
