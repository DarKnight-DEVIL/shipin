import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler } from "@/utils/errors";
import {
  readAndValidateBody,
  shipmentUpdateBodySchema,
} from "@/lib/validation";

/**
 * PATCH /api/admin/shipments/[shipmentId]
 *
 * Update the courier, tracking number, and package dimensions of a shipment.
 * Admin-only; the caller must hold an elevated MFA session.
 *
 * Only the fields present in the body are written, so a partial edit cannot
 * blank out values the client did not send.
 */

function readDimension(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;

  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error("INVALID_DIMENSION");
  }

  return parsed;
}

export const PATCH = withErrorHandler(
  async (
    request: NextRequest,
    { params }: { params: Promise<{ shipmentId: string }> }
  ) => {
    let admin: Awaited<ReturnType<typeof requireAdmin>>;
    try {
      try {
        admin = await requireAdmin(request);
      } catch (error) {
        const authError = getAdminAuthError(error);

        return NextResponse.json(
          { success: false, error: authError.error },
          { status: authError.status }
        );
      }

      const { shipmentId } = await params;

      if (!shipmentId) {
        return NextResponse.json(
          { success: false, error: "Shipment ID is required." },
          { status: 400 }
        );
      }

      const parsed = await readAndValidateBody(
        request,
        shipmentUpdateBodySchema
      );

      if (!parsed.success) {
        return NextResponse.json(
          { success: false, error: "Invalid request body." },
          { status: 400 }
        );
      }

      const payload = parsed.data;

      const update: Record<string, unknown> = {
        updatedAt: FieldValue.serverTimestamp(),
      };

      if (payload.courier !== undefined) {
        update.courier = payload.courier;
      }

      if (payload.tracking !== undefined) {
        update.tracking = payload.tracking;
      }

      try {
        for (const field of ["weight", "length", "width", "height"] as const) {
          const dimension = readDimension(payload[field]);

          if (dimension !== undefined) {
            update[field] = dimension;
          }
        }
      } catch {
        return NextResponse.json(
          {
            success: false,
            error: "Weight and dimensions must be non-negative numbers.",
          },
          { status: 400 }
        );
      }

      if (Object.keys(update).length === 1) {
        return NextResponse.json(
          { success: false, error: "No shipment fields were provided." },
          { status: 400 }
        );
      }

      const shipmentRef = adminDb.collection("shipments").doc(shipmentId);
      const snapshot = await shipmentRef.get();

      if (!snapshot.exists) {
        return NextResponse.json(
          { success: false, error: "Shipment not found." },
          { status: 404 }
        );
      }

      await shipmentRef.update(update);

      await recordAdminAudit({
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: "shipment.updated",
        targetType: "request",
        targetId: shipmentId,
        detail: { fields: Object.keys(update) },
      });

      return NextResponse.json({ success: true });
    } catch (error) {
      console.error("Update shipment failed:", error);

      return NextResponse.json(
        {
          success: false,
          // Raw Firestore messages leak collection paths and document ids, so
          // the client gets a generic failure; the detail goes to the log above.
          error: "Unable to update shipment.",
        },
        { status: 500 }
      );
    }
  }
);
