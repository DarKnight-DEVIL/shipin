/**
 * Ownership rules for inspection photos in R2.
 *
 * Both R2 routes used to prove only "you are signed in": any account could
 * exchange an object key for a signed URL once they had it, and uploads were
 * authorised on the profile's role alone. The key is derived from the request
 * id, so the request document is the authorization boundary, and a staff action
 * has to pass the same admin gate (MFA included) as every other admin action.
 *
 * Keys are `inspection/<requestId>/<uuid>.<ext>` (see /api/r2/upload).
 */
import { adminDb } from "@/lib/firebaseAdmin";

export interface R2AccessDenial {
  status: 400 | 403 | 404;
  error: string;
  code: string;
}

export type InspectionAccess =
  | { allowed: true; via: "owner" | "staff" }
  | { allowed: false; denial: R2AccessDenial };

/** Extract the request id from an inspection object key, or null. */
export function parseInspectionKey(key: string): string | null {
  const match = /^inspection\/([^/]+)\/[^/]+$/.exec(key);
  return match ? match[1] : null;
}

/**
 * Who may read a request's inspection photos.
 *
 * The owner reads their own evidence through the customer gate. A staff read is
 * an administrator action, reported as `via: "staff"` so the route can put it
 * behind `requireAdmin` — the gate that enforces MFA. Deciding on the role here
 * and stopping was the gap: a valid admin ID token without an elevated session
 * could mint URLs for any customer's evidence.
 *
 * A request that does not exist and a request owned by somebody else return the
 * same 404: telling a caller "this exists but is not yours" turns the endpoint
 * into an oracle for guessing request ids.
 */
export async function authorizeInspectionAccess(
  uid: string,
  requestId: string
): Promise<InspectionAccess> {
  if (!requestId) {
    return {
      allowed: false,
      denial: {
        status: 400,
        error: "Invalid inspection photo path.",
        code: "INVALID_REQUEST_BODY",
      },
    };
  }

  // One RPC for both documents: the owner check and the admin check need
  // different collections, but nothing requires them to be separate trips.
  const [requestSnapshot, profileSnapshot] = await adminDb.getAll(
    adminDb.collection("requests").doc(requestId),
    adminDb.collection("users").doc(uid)
  );

  const ownerId = requestSnapshot.exists
    ? String(requestSnapshot.data()?.userId ?? "")
    : "";

  if (ownerId && ownerId === uid) {
    return { allowed: true, via: "owner" };
  }

  const role = profileSnapshot.exists
    ? profileSnapshot.data()?.role
    : undefined;

  if (role === "admin") {
    return { allowed: true, via: "staff" };
  }

  return {
    allowed: false,
    denial: {
      status: 404,
      error: "Request not found.",
      code: "REQUEST_NOT_FOUND",
    },
  };
}
