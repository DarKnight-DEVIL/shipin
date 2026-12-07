import { NextRequest, NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";

import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import {
  InvalidAdminPageParamError,
  parseAdminPageParams,
  toAdminPage,
} from "@/lib/adminPagination";
import { childLogger } from "../../../../lib/logger";
import { recordAdminAudit } from "@/lib/adminAudit";
import { adminUserRoleBodySchema, readAndValidateBody } from "@/lib/validation";
import { recordAdminRead } from "@/lib/adminReadMetrics";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type AssignableRole = "admin" | "customer";

export interface AdminUserRow {
  uid: string;
  email: string;
  displayName: string;
  role: AssignableRole;
  mfaEnabled: boolean;
  /**
   * Read from Auth, not from the profile document: the Firestore copy is only
   * written by the admin override, so a customer who clicked the email link would
   * still look unverified here and the operator would "fix" an account that is fine.
   */
  emailVerified: boolean;
  /** True while a suspension set through /block is in force. */
  blocked: boolean;
  /** Present only on admins whose access has been narrowed. */
  createdAt: number | null;
}

function readRole(value: unknown): AssignableRole {
  return value === "admin" ? "admin" : "customer";
}

function mfaSummary(mfa: unknown): boolean {
  const record = (mfa ?? {}) as Record<string, unknown>;
  const totp = record.totp as { enabled?: boolean } | undefined;
  const sms = record.sms as { enabled?: boolean } | undefined;

  // Security keys are no longer offered, so a leftover record does not count as an
  // enrolled factor here either.
  return Boolean(totp?.enabled || sms?.enabled);
}

/**
 * GET /api/admin/users
 *
 * List accounts with their role so an administrator can see who holds admin
 * rights, newest first, in `?limit`/`?cursor` pages. Never returns secrets,
 * MFA secrets, or tokens.
 */
async function handleGet(request: NextRequest): Promise<NextResponse> {
  await requireAdmin(request);

  const url = new URL(request.url);

  let params;
  try {
    params = parseAdminPageParams(url);
  } catch (error) {
    if (error instanceof InvalidAdminPageParamError) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid limit or cursor.",
          code: error.code,
        },
        { status: 400, headers: NO_STORE }
      );
    }
    throw error;
  }

  let query = adminDb
    .collection("users")
    .orderBy("createdAt", "desc")
    // firestore-list: pagination — cursor + hasMore per page.
    .limit(params.limit);

  if (params.cursorMs !== null) {
    query = query.startAfter(Timestamp.fromMillis(params.cursorMs));
  }

  const snapshot = await query.get();

  // Firestore documents only: the `getUsers` calls below read Firebase Auth,
  // which is a different quota and not what a Firestore cache would save.
  await recordAdminRead({
    route: "users",
    docsRead: snapshot.size,
    limit: params.limit,
  });

  /*
   * Auth is the source of truth for `emailVerified`; Firestore is not updated when
   * a customer clicks the verification link. One bulk lookup for the page's uids
   * rather than one call per row, and a failure falls back to the profile field
   * instead of failing the page - a wrong label is better than no list.
   *
   * This reflects Auth state, not token state: Firebase bakes `email_verified`
   * into the ID token at issuance, so a customer who verified recently can
   * still draw 403 EMAIL_VERIFICATION_REQUIRED until their client refreshes
   * the token (the SDK does so within its ~1h lifetime, and any sign-in issues
   * a fresh one immediately). The list is not wrong when the two disagree —
   * the token is the cache. Both flows where the gap touches a human (the
   * customer's verify-email-link, the admin's verify override) return
   * `tokenRefreshRequired: true` for exactly this reason.
   */
  const verifiedFromAuth = new Map<string, boolean>();

  try {
    const uids = snapshot.docs.map((doc) => ({ uid: doc.id }));

    for (let index = 0; index < uids.length; index += 100) {
      const batch = await adminAuth.getUsers(uids.slice(index, index + 100));

      for (const user of batch.users) {
        verifiedFromAuth.set(user.uid, user.emailVerified);
      }
    }
  } catch (error) {
    console.error("[AdminUsers] Could not read verification state:", error);
  }

  const page = toAdminPage(snapshot.docs, params.limit, (doc) => {
    const data = doc.data() as Record<string, unknown>;
    const createdAt = data.createdAt as { toMillis?: () => number } | undefined;

    return {
      uid: doc.id,
      email: typeof data.email === "string" ? data.email : "",
      displayName: typeof data.displayName === "string" ? data.displayName : "",
      role: readRole(data.role),
      mfaEnabled: mfaSummary(data.mfa),
      emailVerified:
        verifiedFromAuth.get(doc.id) ?? data.emailVerified === true,
      blocked: data.suspended === true || data.disabled === true,
      createdAt:
        typeof createdAt?.toMillis === "function" ? createdAt.toMillis() : null,
    };
  });

  return NextResponse.json(
    {
      success: true,
      users: page.items,
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    },
    { status: 200, headers: NO_STORE }
  );
}

/**
 * PATCH /api/admin/users
 *
 * Change an account's role. Two invariants are enforced here rather than in
 * the UI: an administrator cannot change their own role (that is how people
 * lock themselves out), and the last remaining administrator cannot be
 * demoted (that is how everyone loses admin access).
 */
async function handlePatch(request: NextRequest): Promise<NextResponse> {
  const admin = await requireAdmin(request);

  const parsed = await readAndValidateBody(request, adminUserRoleBodySchema);

  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid request body.",
        code: "INVALID_REQUEST_BODY",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  const { uid, role } = parsed.data;

  if (uid === admin.uid) {
    return NextResponse.json(
      {
        success: false,
        error: "You cannot change your own role.",
        code: "CANNOT_CHANGE_OWN_ROLE",
      },
      { status: 409, headers: NO_STORE }
    );
  }

  const targetRef = adminDb.collection("users").doc(uid);
  const target = await targetRef.get();

  if (!target.exists) {
    return NextResponse.json(
      {
        success: false,
        error: "User not found.",
        code: "USER_PROFILE_NOT_FOUND",
      },
      { status: 404, headers: NO_STORE }
    );
  }

  const currentRole = readRole(target.data()?.role);
  const nextRole = role as AssignableRole;

  if (currentRole === "admin" && nextRole !== "admin") {
    const admins = await adminDb
      .collection("users")
      .where("role", "==", "admin")
      .get();

    if (admins.size <= 1) {
      return NextResponse.json(
        {
          success: false,
          error:
            "This is the last administrator. Promote another account first.",
          code: "LAST_ADMIN",
        },
        { status: 409, headers: NO_STORE }
      );
    }
  }

  await targetRef.update({ role: nextRole });

  /*
   * Role grant/revoke is the most security-sensitive admin action there is:
   * it is the only write that can create another admin. The trail records the
   * direction (from → to) so the log answers "who became admin, when, and by
   * whom" without reading console output.
   */
  await recordAdminAudit({
    actorUid: admin.uid,
    actorEmail: admin.email,
    action: "user.role.set",
    targetType: "user",
    targetId: uid,
    detail: {
      from: target.data()?.role === "admin" ? "admin" : "customer",
      to: nextRole,
    },
  });

  const adminLogger = childLogger({ service: "admin-users" });
  adminLogger.warn(
    `AdminUsers: ${admin.email ?? admin.uid} set role of ${uid} to ${nextRole}`
  );

  return NextResponse.json(
    { success: true, uid, role: nextRole },
    { status: 200, headers: NO_STORE }
  );
}

export const GET = async (request: NextRequest): Promise<NextResponse> => {
  try {
    return await handleGet(request);
  } catch (error) {
    const authError = getAdminAuthError(error);

    if (authError.status !== 500) {
      return NextResponse.json(
        { success: false, error: authError.error },
        { status: authError.status, headers: NO_STORE }
      );
    }

    console.error("[AdminUsers] Unexpected GET error:", error);

    return NextResponse.json(
      { success: false, error: "Unable to load users." },
      { status: 500, headers: NO_STORE }
    );
  }
};

export const PATCH = async (request: NextRequest): Promise<NextResponse> => {
  try {
    return await handlePatch(request);
  } catch (error) {
    const authError = getAdminAuthError(error);

    if (authError.status !== 500) {
      return NextResponse.json(
        { success: false, error: authError.error },
        { status: authError.status, headers: NO_STORE }
      );
    }

    console.error("[AdminUsers] Unexpected PATCH error:", error);

    return NextResponse.json(
      { success: false, error: "Unable to update that user." },
      { status: 500, headers: NO_STORE }
    );
  }
};
