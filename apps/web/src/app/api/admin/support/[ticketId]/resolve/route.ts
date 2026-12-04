import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler } from "@/utils/errors";
import { ticketIdSchema } from "@/lib/validation";

/**
 * POST /api/admin/support/[ticketId]/resolve
 *
 * Resolve a support ticket. This used to be a direct browser-side
 * `updateDoc` from the admin support surfaces — a write the Firestore
 * rules allow only to administrators, with no audit row. The server owns
 * the state change now.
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

    const data = snapshot.data() ?? {};

    // Idempotent by design: resolving an already-resolved ticket is a
    // no-op write, not an error — two admins can act on the same queue.
    if (data.status !== "resolved") {
      await ticketRef.update({
        status: "resolved",
        resolvedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      await recordAdminAudit({
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: "support.ticket_resolved",
        targetType: "supportTicket",
        targetId: ticketId,
        detail: { customerId: data.customerId ?? null },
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
