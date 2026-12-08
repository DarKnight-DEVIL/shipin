import { NextRequest, NextResponse } from "next/server";

import { requireAuthWithProfile } from "@/lib/auth";
import { adminAuth } from "@/lib/firebaseAdmin";
import { clientEnv } from "@/config/env";
import { fetchWithTimeout } from "@/lib/http";
import { validatePassword } from "@/lib/passwordPolicy";
import {
  clearCurrentPasswordAttempts,
  refundCurrentPasswordAttempt,
  reserveCurrentPasswordAttempt,
} from "@/lib/passwordChangeAttempts";
import { createShipINError, withErrorHandler } from "@/utils/errors";
import {
  passwordChangeBodySchema,
  readAndValidateBody,
} from "@/lib/validation";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/user/password
 *
 * The only password-change path the app uses. Changing a password client-side
 * with `updatePassword` means the policy lives only in the browser, where a
 * direct SDK call ignores it; here the policy is enforced server-side and the
 * change itself goes through the Admin SDK.
 *
 * The current password is re-verified with Identity Toolkit when the account
 * signs in with a password, so a stolen ID token cannot be used to set a new
 * password on its own.
 */
async function verifyCurrentPassword(
  email: string,
  password: string
): Promise<boolean> {
  const apiKey = clientEnv.NEXT_PUBLIC_FIREBASE_API_KEY;

  if (!apiKey) return false;

  try {
    // `fetchWithTimeout`, never a bare `fetch`: a hung Identity Toolkit call
    // would hold this route open for the whole serverless invocation. The
    // abort lands in the catch below, which fails closed.
    const response = await fetchWithTimeout(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, returnSecureToken: false }),
        cache: "no-store",
      }
    );

    return response.ok;
  } catch {
    /*
     * A transport failure - the timeout above, DNS, TLS - is not a rejected
     * password. Answering `false` here would tell the user their password is
     * wrong and invite a retry loop with a credential that may be fine. 503
     * keeps the question open, and the caller can try again.
     */
    throw createShipINError(
      "Could not verify your current password right now. Try again.",
      "EXTERNAL_SERVICE_ERROR",
      503
    );
  }
}

export const POST = withErrorHandler(async (request: NextRequest) => {
  const auth = await requireAuthWithProfile(request);
  if (auth instanceof NextResponse) return auth;

  const parsed = await readAndValidateBody(request, passwordChangeBodySchema);

  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: "A new password is required.",
        code: "VALIDATION_ERROR",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  const { currentPassword, newPassword } = parsed.data;

  const user = await adminAuth.getUser(auth.profile.uid);
  const email = user.email ?? null;

  const policy = validatePassword(newPassword, { email });

  if (!policy.valid) {
    return NextResponse.json(
      {
        success: false,
        error: policy.errors[0],
        errors: policy.errors,
        code: "WEAK_PASSWORD",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  if (!email) {
    return NextResponse.json(
      {
        success: false,
        error: "This account has no email address.",
        code: "VALIDATION_ERROR",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  // Whether the account even has a password is read from Auth, not from the
  // browser: a social-only account is setting its first password, an account
  // with one must prove it still knows the old value.
  const hasPasswordProvider = user.providerData.some(
    (provider) => provider.providerId === "password"
  );

  if (hasPasswordProvider) {
    if (typeof currentPassword !== "string" || currentPassword.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Enter your current password.",
          code: "CURRENT_PASSWORD_REQUIRED",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    /*
     * Take the attempt before making it. This route is a password oracle for a
     * stolen ID token, and the global limiter only counts per address; the
     * reservation is atomic so parallel guesses cannot all slip through a
     * check-then-count gate.
     */
    const reservation = await reserveCurrentPasswordAttempt(auth.profile.uid);

    if (!reservation.allowed) {
      const minutes = Math.ceil(reservation.retryAfterMs / 60_000);

      return NextResponse.json(
        {
          success: false,
          error: `Too many failed attempts. Try again in ${minutes} minute${
            minutes === 1 ? "" : "s"
          }.`,
          code: "PASSWORD_VERIFY_LOCKED",
        },
        {
          status: 429,
          headers: {
            ...NO_STORE,
            // Seconds per RFC 9110, so a client waits the budget out instead of
            // guessing and spending another refusal. The window is always
            // positive here, so this rounds up to at least one second.
            "Retry-After": String(Math.ceil(reservation.retryAfterMs / 1000)),
          },
        }
      );
    }

    let verified: boolean;
    try {
      verified = await verifyCurrentPassword(email, currentPassword);
    } catch (error) {
      // The password was never judged, so give the reservation back: an
      // Identity Toolkit outage must not spend a customer's budget.
      try {
        await refundCurrentPasswordAttempt(auth.profile.uid);
      } catch {
        // The 503 is the answer that matters; the counter is best-effort here.
      }
      throw error;
    }

    if (!verified) {
      return NextResponse.json(
        {
          success: false,
          error: "Your current password is incorrect.",
          code: "INVALID_CREDENTIALS",
        },
        { status: 401, headers: NO_STORE }
      );
    }

    try {
      await clearCurrentPasswordAttempts(auth.profile.uid);
    } catch {
      // Verified is verified: a failed counter reset must not fail the change.
    }
  }

  if (currentPassword === newPassword) {
    return NextResponse.json(
      {
        success: false,
        error: "New password must be different.",
        code: "SAME_PASSWORD",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  await adminAuth.updateUser(auth.profile.uid, { password: newPassword });

  // A password change ends other sessions: a token minted before it should not
  // keep working from a device that no longer knows the credential.
  await adminAuth.revokeRefreshTokens(auth.profile.uid);

  return NextResponse.json(
    { success: true },
    { status: 200, headers: NO_STORE }
  );
});
