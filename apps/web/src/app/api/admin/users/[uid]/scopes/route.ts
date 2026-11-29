import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler, createShipINError } from "@/utils/errors";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import { readAndValidateBody, userScopesBodySchema } from "@/lib/validation";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * PATCH /api/admin/users/[uid]/scopes
 *
 * Sets which capabilities an administrator carries. The list replaces the
 * previous one wholesale — partial updates are how scope drift sneaks in — and
 * an empty list means full access, same as a profile with no field at all.
 *
 * Guardrails:
 *   - admin only, behind the MFA gate, scoped to `users` (so only an operator
 *     with user-management capability can reshape anyone's powers);
 *   - an admin cannot change their own scopes: the last person able to grant
 *     full access must not be able to lock themselves out of the ability to
 *     grant it back;
 *   - every change is audited with the before and after lists.
 */
export const PATCH = withErrorHandler(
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
          error: "You cannot change your own capabilities.",
          code: "SELF_MODIFICATION",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    const parsed = await readAndValidateBody(req, userScopesBodySchema);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: "Send a scopes array of known capabilities.",
          code: "INVALID_REQUEST_BODY",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    const scopes = parsed.data.scopes;
    const userRef = adminDb.collection("users").doc(uid);
    const snapshot = await userRef.get();

    if (!snapshot.exists) {
      return NextResponse.json(
        { success: false, error: "User not found." },
        { status: 404, headers: NO_STORE }
      );
    }

    const profile = snapshot.data() ?? {};
    if (profile.role !== "admin") {
      return NextResponse.json(
        {
          success: false,
          error: "Scopes apply to administrator accounts only.",
          code: "NOT_AN_ADMIN",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    const previous = Array.isArray(profile.adminScopes)
      ? (profile.adminScopes as string[])
      : [];

    // An empty list removes the field entirely: "no field" and "empty" mean the
    // same thing (full access), and a stale empty array would read as a
    // restriction that isn't there.
    await userRef.update(
      scopes.length > 0
        ? { adminScopes: scopes, updatedAt: new Date() }
        : { adminScopes: FieldValue.delete(), updatedAt: new Date() }
    );

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email ?? null,
      action: "user.scopes_changed",
      targetType: "user",
      targetId: uid,
      detail: { previous, scopes },
    });

    return NextResponse.json(
      { success: true, uid, scopes },
      { headers: NO_STORE }
    );
  }
);
