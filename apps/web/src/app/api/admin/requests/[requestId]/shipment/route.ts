import { NextResponse } from "next/server";

import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";

import { adminDb } from "@/lib/firebaseAdmin";
import { FieldValue } from "firebase-admin/firestore";

import { sendNotification } from "@/features/notifications/services/notificationService";
import { WHATSAPP_TEMPLATES } from "@/features/notifications/templates";
import type { NotificationCategory } from "@/features/notifications/services/notificationService";
import { withErrorHandler } from "@/utils/errors";
import { readAndValidateBody, shipmentBodySchema } from "@/lib/validation";
import { generateTrackingId } from "@/lib/trackingId";
import { createPublicTrackingUrl } from "@/lib/trackingToken";
import { siteConfig } from "@/config/site";

interface RouteContext {
  params: Promise<{
    requestId: string;
  }>;
}

/** This route awaits a notification, which may send email; bound the request. */
export const maxDuration = 60;

export const POST = withErrorHandler(
  async (request: Request, context: RouteContext) => {
    let admin: Awaited<ReturnType<typeof requireAdmin>>;
    try {
      admin = await requireAdmin(request);
    } catch (error) {
      const authError = getAdminAuthError(error);
      return NextResponse.json(
        { error: authError.error },
        { status: authError.status }
      );
    }

    const { requestId } = await context.params;

    const parsed = await readAndValidateBody(request, shipmentBodySchema);

    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: "Request ID, carrier, and tracking number are required.",
        },
        { status: 400 }
      );
    }

    const {
      internalTrackingId,
      carrier,
      trackingNumber,
      estimatedDelivery,
      trackingUrl,
      createdAt,
    } = parsed.data;

    if (!requestId) {
      return NextResponse.json(
        {
          success: false,
          error: "Request ID, carrier, and tracking number are required.",
        },
        { status: 400 }
      );
    }

    const requestRef = adminDb.collection("requests").doc(requestId);

    const snapshot = await requestRef.get();

    if (!snapshot.exists) {
      return NextResponse.json(
        {
          success: false,
          error: "Request not found.",
        },
        { status: 404 }
      );
    }

    const requestData = snapshot.data();

    if (!requestData) {
      throw new Error("Unable to read request data.");
    }

    // Keep the ID an edit already recorded; mint one only for a first shipment.
    const trackingId = internalTrackingId || (await generateTrackingId());

    /*
     * The public tracking link carries the signed token a legacy sequential id
     * needs. Generating it here means the shipment notification (and the admin
     * response) hand the customer a link that still works after old ids stop
     * being readable on their own.
     */
    const publicTrackingUrl = createPublicTrackingUrl(trackingId);
    const absoluteTrackingUrl = publicTrackingUrl
      ? `${siteConfig.url.replace(/\/+$/, "")}${publicTrackingUrl}`
      : null;

    await requestRef.update({
      tracking: {
        internalTrackingId: trackingId,
        carrier,
        trackingNumber: trackingNumber.trim(),
        estimatedDelivery: estimatedDelivery ?? null,
        trackingUrl: trackingUrl ?? "",
        createdAt: createdAt ?? FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    });

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email,
      action: "request.shipment_recorded",
      targetType: "request",
      targetId: requestId,
      detail: { carrier, trackingId },
    });

    // Send notification if status is packed (will be moved to shipped)
    if (requestData.status === "packed") {
      try {
        const userId = requestData.userId;
        const customerName =
          requestData.customerName ||
          requestData.shippingAddress?.firstName ||
          "Customer";

        await sendNotification({
          userId,
          requestId,
          title: "Package Shipped",
          message: absoluteTrackingUrl
            ? `Your package has been shipped with ${carrier}. Track it: ${absoluteTrackingUrl}`
            : `Your package has been shipped with ${carrier}. Tracking: ${trackingNumber}`,
          type: "shipped",
          category: "shipment" as NotificationCategory,
          channels: {
            inApp: true,
            email: true,
            whatsapp: true,
          },
          whatsapp: {
            templateName: WHATSAPP_TEMPLATES.packageShipped,
            languageCode: "en",
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: customerName },
                  { type: "text", text: trackingNumber },
                  { type: "text", text: carrier },
                ],
              },
            ],
          },
        });
      } catch (error) {
        console.error("Shipment notification failed:", error);
      }
    }

    return NextResponse.json({
      success: true,
      trackingId,
      publicTrackingUrl,
    });
  }
);
