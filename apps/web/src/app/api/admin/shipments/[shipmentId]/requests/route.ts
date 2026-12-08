import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler } from "@/utils/errors";
import { readAndValidateBody, idSchema } from "@/lib/validation";
import { z } from "zod";

/**
 * POST /api/admin/shipments/[shipmentId]/requests
 *
 * Put a request into a consolidation shipment. This used to be a direct
 * browser-side transaction from the admin consolidation panel: the pair
 * write (shipment gains the request id, request gains the consolidation
 * pointer) is one fact, so it stays one transaction - but the server owns
 * it now, with the existence checks and the audit row.
 */

const addRequestToShipmentBodySchema = z
  .object({
    requestId: idSchema,
  })
  .strict();

export const POST = withErrorHandler(
  async (
    request: NextRequest,
    { params }: { params: Promise<{ shipmentId: string }> }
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

    const parsedParams = z
      .object({ shipmentId: idSchema })
      .safeParse(await params);

    if (!parsedParams.success) {
      return NextResponse.json(
        { success: false, error: "Invalid shipment ID." },
        { status: 400 }
      );
    }

    const { shipmentId } = parsedParams.data;

    const parsed = await readAndValidateBody(
      request,
      addRequestToShipmentBodySchema
    );
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Invalid request body." },
        { status: 400 }
      );
    }

    const { requestId } = parsed.data;

    const shipmentRef = adminDb.collection("shipments").doc(shipmentId);
    const requestRef = adminDb.collection("requests").doc(requestId);

    // Both writes describe one fact, so they commit together: a shipment
    // that lists a request the request does not point back to is a
    // corrupt pair. Both documents are read inside the transaction, so
    // the existence and ownership checks see the same state the write
    // commits against.
    try {
      await adminDb.runTransaction(async (transaction) => {
        const shipmentSnap = await transaction.get(shipmentRef);
        const requestSnap = await transaction.get(requestRef);

        if (!shipmentSnap.exists) {
          throw new Error("SHIPMENT_NOT_FOUND");
        }

        if (!requestSnap.exists) {
          throw new Error("REQUEST_NOT_FOUND");
        }

        const shipmentData = shipmentSnap.data() ?? {};
        const requestData = requestSnap.data() ?? {};

        // A shipment consolidates one customer's requests. The panel's
        // data is not the authority: a request owned by someone else
        // must not enter it, whatever the browser sent.
        if (requestData.userId !== shipmentData.userId) {
          throw new Error("REQUEST_OWNER_MISMATCH");
        }

        transaction.update(shipmentRef, {
          requestIds: FieldValue.arrayUnion(requestId),

          updatedAt: FieldValue.serverTimestamp(),
        });

        transaction.update(requestRef, {
          consolidation: {
            enabled: true,

            shipmentId,

            consolidatedAt: FieldValue.serverTimestamp(),
          },
        });
      });
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "SHIPMENT_NOT_FOUND") {
          return NextResponse.json(
            { success: false, error: "Shipment not found." },
            { status: 404 }
          );
        }

        if (error.message === "REQUEST_NOT_FOUND") {
          return NextResponse.json(
            { success: false, error: "Request not found." },
            { status: 404 }
          );
        }

        if (error.message === "REQUEST_OWNER_MISMATCH") {
          return NextResponse.json(
            {
              success: false,
              error:
                "This request belongs to a different customer and cannot be added to this shipment.",
            },
            { status: 409 }
          );
        }
      }
      throw error;
    }

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email,
      action: "shipment.request_added",
      targetType: "shipment",
      targetId: shipmentId,
      detail: { requestId },
    });

    return NextResponse.json(
      { success: true },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
);
