import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler } from "@/utils/errors";
import { ticketIdSchema } from "@/lib/validation";

/**
 * POST /api/admin/support/[ticketId]/read
 *
 * Clear the admin-side unread flag on a support ticket. The customer-side
 * flag stays a customer-only write in the shared client (the Firestore
 * rules scope it to exactly two keys); the admin-side flag is an admin
 * write and belongs behind this route, with an audit row.
 */

export const POST = withErrorHandler(
  async (
    request: NextRequest,
    { params }: { params: Promise<{ ticketId: string }> }
  ) => {
    let admin: Awaited<ReturnType<typeof requireAdmin>>;
    try {
      admin = await requireAdmin(request);
    } catch (error) {
      const authError = getAdminAuthError(error);

      return NextResponse.json(
        { success: false, error: authError.error },
        { status: authError.status }
      );
    }

    const parsedParams = ticketIdSchema.safeParse(await params);

    if (!parsedParams.success) {
      return NextResponse.json(
        { success: false, error: "Invalid ticket ID." },
        { status: 400 }
      );
    }

    const { ticketId } = parsedParams.data;

    const ticketRef = adminDb.collection("supportTickets").doc(ticketId);
    const snapshot = await ticketRef.get();

    if (!snapshot.exists) {
      return NextResponse.json(
        { success: false, error: "Ticket not found." },
        { status: 404 }
      );
    }

    // Idempotent by design: marking a read ticket read is a no-op write -
    // the sidebar re-marks on every selection.
    if (snapshot.data()?.adminUnread !== false) {
      await ticketRef.update({
        adminUnread: false,
        updatedAt: FieldValue.serverTimestamp(),
      });

      await recordAdminAudit({
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: "support.ticket_marked_read",
        targetType: "supportTicket",
        targetId: ticketId,
      });
    }

    return NextResponse.json(
      { success: true },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
);
