import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler } from "@/utils/errors";
import { readAndValidateBody } from "@/lib/validation";
import { z } from "zod";

/**
 * POST /api/admin/shipments
 *
 * Start an empty consolidation shipment for a customer. This used to be a
 * direct browser-side `addDoc` from the admin consolidation panel — an
 * admin write with no validation, no audit row, and its initial state
 * duplicated in client code. The server owns the initial state now.
 */

const createShipmentBodySchema = z
  .object({
    userId: z.string().trim().min(1).max(128),
  })
  .strict();

export const POST = withErrorHandler(async (request: NextRequest) => {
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

  const parsed = await readAndValidateBody(request, createShipmentBodySchema);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: "Invalid request body." },
      { status: 400 }
    );
  }

  const { userId } = parsed.data;

  const ref = await adminDb.collection("shipments").add({
    userId,

    requestIds: [],

    status: "building",

    tracking: "",

    courier: "",

    weight: 0,

    length: 0,

    width: 0,

    height: 0,

    createdAt: FieldValue.serverTimestamp(),

    updatedAt: FieldValue.serverTimestamp(),
  });

  await recordAdminAudit({
    actorUid: admin.uid,
    actorEmail: admin.email,
    action: "shipment.created",
    targetType: "shipment",
    targetId: ref.id,
    detail: { userId },
  });

  return NextResponse.json(
    { success: true, shipmentId: ref.id },
    {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    }
  );
});
