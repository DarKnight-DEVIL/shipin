/**
 * Ownership rules for inspection photos in R2.
 *
 * The key identifies a request, and that request document is the authorization
 * boundary: its customer reads its own evidence, an administrator may read any,
 * and everyone else learns nothing — a stranger and a missing request get the
 * same answer, so the endpoint cannot be used to probe for request ids.
 *
 * A staff read is only *eligible* here. The route still has to pass the
 * MFA-enforcing admin gate, because authorising on the role alone let a valid
 * admin token without an elevated session mint URLs for any customer's evidence.
 *
 * Keys are `inspection/<requestId>/<uuid>.<ext>` (see /api/r2/upload).
 */
import { adminDb } from "@/lib/firebaseAdmin";

const INSPECTION_KEY = /^inspection\/([^/]+)\/[^/]+$/;

/** Extract the request id from an inspection object key, or null. */
export function parseInspectionKey(key: string): string | null {
  return INSPECTION_KEY.exec(key)?.[1] ?? null;
}

/**
 * How `uid` may read `requestId`'s photos: as the owner, as staff (the route
 * still owes the admin gate), or not at all.
 */
export async function authorizeInspectionAccess(
  uid: string,
  requestId: string
): Promise<"owner" | "staff" | null> {
  // One RPC for both documents: the owner check and the admin check read
  // different collections, and nothing requires two trips.
  const [requestSnapshot, profileSnapshot] = await adminDb.getAll(
    adminDb.collection("requests").doc(requestId),
    adminDb.collection("users").doc(uid)
  );

  const ownerId = requestSnapshot.exists
    ? String(requestSnapshot.data()?.userId ?? "")
    : "";

  if (ownerId === uid) return "owner";

  const role = profileSnapshot.exists
    ? profileSnapshot.data()?.role
    : undefined;

  return role === "admin" ? "staff" : null;
}
