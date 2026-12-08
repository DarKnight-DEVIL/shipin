import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { idSchema } from "@/lib/validation";
import { withErrorHandler } from "@/utils/errors";

/**
 * GET /api/admin/requests/[requestId]/staff-attribution
 *
 * Resolve the operator email behind each uid the request's refund records
 * name, for display in the admin SupportPanel.
 *
 * Why this endpoint exists: the operator's email used to be stored directly
 * on the request document (`partialRefundOffer.createdByEmail` and
 * `partialRefunds[].createdByEmail`), but the customer who owns that document
 * can read it from the client SDK - which disclosed the operator's address
 * and the fact that it holds administrator rights. The stored copies are gone
 * (migration 008; writers no longer set the field), and the email now lives
 * only in staff-only places: `users/{uid}` (self-read only under the rules,
 * but the Admin SDK bypasses rules server-side) and `adminAuditLog`.
 *
 * The customer's own view never calls this endpoint and never sees the
 * emails; the admin panel merges the result into what it already renders.
 */

export const GET = withErrorHandler(
  async (
    request: NextRequest,
    { params }: { params: Promise<{ requestId: string }> }
  ) => {
    try {
      await requireAdmin(request);
    } catch (error) {
      const authError = getAdminAuthError(error);

      return NextResponse.json(
        { success: false, error: authError.error },
        { status: authError.status }
      );
    }

    const { requestId } = await params;

    if (!idSchema.safeParse(requestId).success) {
      return NextResponse.json(
        { success: false, error: "Invalid request ID." },
        { status: 400 }
      );
    }

    const snapshot = await adminDb.collection("requests").doc(requestId).get();

    if (!snapshot.exists) {
      return NextResponse.json(
        { success: false, error: "Request not found.", code: "NOT_FOUND" },
        { status: 404 }
      );
    }

    const data = snapshot.data() ?? {};

    // Every distinct operator uid the customer-readable records name. The
    // stored email copies are gone; only the opaque uids remain.
    const uids = new Set<string>();

    const offer = data.partialRefundOffer as
      { createdBy?: unknown } | undefined;
    if (typeof offer?.createdBy === "string" && offer.createdBy) {
      uids.add(offer.createdBy);
    }

    const refunds = data.partialRefunds as unknown;
    if (Array.isArray(refunds)) {
      for (const entry of refunds) {
        const createdBy = (entry as { createdBy?: unknown } | null)?.createdBy;
        if (typeof createdBy === "string" && createdBy) uids.add(createdBy);
      }
    }

    /*
     * One batched read for every operator, not one read each. `getAll` carries
     * the whole set in a single request; a per-uid `get()` made a request that
     * named five operators cost five round trips. An operator whose account was
     * deleted simply contributes no email - the panel then shows nothing for
     * that entry, exactly as it does today for a record without an email.
     */
    const ids = [...uids];

    const profiles =
      ids.length === 0
        ? []
        : await adminDb.getAll(
            ...ids.map((uid) => adminDb.collection("users").doc(uid))
          );

    const emails: Record<string, string | null> = {};

    for (const profile of profiles) {
      const email = profile.data()?.email;
      emails[profile.id] = typeof email === "string" ? email : null;
    }

    return NextResponse.json(
      { success: true, emails },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
);
