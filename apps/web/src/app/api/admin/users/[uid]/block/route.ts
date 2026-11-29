import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler, createShipINError } from "@/utils/errors";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import { readAndValidateBody, userBlockBodySchema } from "@/lib/validation";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/admin/users/[uid]/block
 *
 * Suspends or re-enables an account. The flag it writes is the same one the
 * platform already enforces everywhere: every authenticated call reads the
 * user's profile and refuses a suspended, disabled, banned or deleted account
 * immediately (`lib/auth.ts` for customers, `lib/adminAuth.ts` for admins), so
 * a block takes effect on the account's next request rather than when the
 * Firebase ID token happens to expire.
 *
 * Guardrails:
 *   - admin only, behind the MFA gate, and scoped to `users`;
 *   - a written reason is mandatory and goes to `adminAuditLog` with the actor;
 *   - an admin cannot block themselves, which would lock the operator out of
 *     the very panel they are acting from;
 *   - blocking an already-blocked account, or unblocking a live one, answers
 *     409 so a repeated click is surfaced rather than silently accepted.
 *
 * Deletion stays a separate, irreversible flow with its own confirmations; this
 * endpoint is the reversible "stop this account for now" action.
 */
export const POST = withErrorHandler(
  async (req: NextRequest, context: { params: Promise<{ uid: string }> }) => {
    let admin;
    try {
      admin = await requireAdmin(req, "users");
    } catch (error) {
      const authError = getAdminAuthError(error);
      throw createShipINError(
        authError.error,
        "AUTHORIZATION_ERROR",
        authError.status
      );
    }

    const { uid } = await context.params;
    if (!uid) {
      return NextResponse.json(
        { success: false, error: "User ID is required." },
        { status: 400, headers: NO_STORE }
      );
    }

    if (uid === admin.uid) {
      return NextResponse.json(
        {
          success: false,
          error: "You cannot block your own account.",
          code: "SELF_BLOCK",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    const parsed = await readAndValidateBody(req, userBlockBodySchema);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: "A block action and a written reason are required.",
          code: "INVALID_REQUEST_BODY",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    const { action, reason } = parsed.data;
    const userRef = adminDb.collection("users").doc(uid);
    const snapshot = await userRef.get();

    if (!snapshot.exists) {
      return NextResponse.json(
        { success: false, error: "User not found." },
        { status: 404, headers: NO_STORE }
      );
    }

    const profile = snapshot.data() ?? {};
    const currentlyBlocked = Boolean(profile.suspended || profile.disabled);
    const blocking = action === "suspend";

    if (blocking === currentlyBlocked) {
      return NextResponse.json(
        {
          success: false,
          error: blocking
            ? "This account is already blocked."
            : "This account is not blocked.",
          code: "ALREADY_IN_STATE",
        },
        { status: 409, headers: NO_STORE }
      );
    }

    const blockField = "suspended";
    await userRef.update(
      blocking
        ? {
            [blockField]: true,
            blockReason: reason,
            blockedAt: FieldValue.serverTimestamp(),
            blockedBy: admin.uid,
            updatedAt: FieldValue.serverTimestamp(),
          }
        : {
            [blockField]: FieldValue.delete(),
            blockReason: FieldValue.delete(),
            blockedAt: FieldValue.delete(),
            blockedBy: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          }
    );

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email ?? null,
      action: blocking ? "user.blocked" : "user.unblocked",
      targetType: "user",
      targetId: uid,
      detail: { reason, status: blocking ? "suspended" : "active" },
    });

    return NextResponse.json(
      {
        success: true,
        uid,
        blocked: blocking,
        status: blocking ? "suspended" : "active",
      },
      { headers: NO_STORE }
    );
  }
);
