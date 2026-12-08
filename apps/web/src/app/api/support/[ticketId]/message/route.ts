import { NextRequest, NextResponse } from "next/server";
import { withErrorHandler } from "@/utils/errors";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAuthWithProfile } from "@/lib/auth";
import { deniedByPolicy } from "@/lib/policyGuard";

import { sendNotification } from "@/features/notifications/services/notificationService";
import { WHATSAPP_TEMPLATES } from "@/features/notifications/templates";
import {
  readAndValidateBody,
  supportMessageBodySchema,
} from "@/lib/validation";

const NO_STORE = { "Cache-Control": "no-store" } as const;

interface RouteContext {
  params: Promise<{
    ticketId: string;
  }>;
}

/** This route awaits a notification, which may send email; bound the request. */
export const maxDuration = 60;

export const POST = withErrorHandler(
  async (request: NextRequest, context: RouteContext) => {
    // --- 1. Authenticate the caller ---
    const auth = await requireAuthWithProfile(request);
    if (auth instanceof NextResponse) return auth;

    const { ticketId } = await context.params;

    const parsed = await readAndValidateBody(request, supportMessageBodySchema);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: "Ticket ID, sender and message are required.",
          code: "INVALID_REQUEST_BODY",
        },
        {
          status: 400,
          headers: NO_STORE,
        }
      );
    }

    const { sender, message } = parsed.data;

    // Trim once to preserve intentional internal whitespace while rejecting
    // empty content.
    const rawMessage = message.trim();

    if (!ticketId || !rawMessage) {
      return NextResponse.json(
        {
          success: false,
          error: "Ticket ID, sender and message are required.",
          code: "INVALID_REQUEST_BODY",
        },
        {
          status: 400,
          headers: NO_STORE,
        }
      );
    }

    // The caller may only speak as themselves: admins post as admin,
    // customers post as customer. This stops a customer impersonating
    // support inside the message stream.
    if (sender !== auth.profile.role) {
      return NextResponse.json(
        {
          success: false,
          error: "You can only send messages as your own role.",
          code: "AUTHORIZATION_ERROR",
        },
        { status: 403, headers: NO_STORE }
      );
    }

    /*
     * LOAD SUPPORT TICKET
     */
    const ticketRef = adminDb.collection("supportTickets").doc(ticketId);

    const ticketSnapshot = await ticketRef.get();

    if (!ticketSnapshot.exists) {
      return NextResponse.json(
        {
          success: false,
          error: "Support ticket not found.",
          code: "NOT_FOUND",
        },
        {
          status: 404,
          headers: NO_STORE,
        }
      );
    }

    const ticketData = ticketSnapshot.data() as
      Record<string, unknown> | undefined;

    if (!ticketData) {
      throw new Error("Unable to read support ticket.");
    }

    // Authorization: decided by the central policy table (self) - a customer
    // may only reply to their own tickets; a foreign id answers 404.
    if (
      sender === "customer" &&
      deniedByPolicy("/api/support/[ticketId]/message", auth.profile, {
        ownerId: ticketData.customerId as string | undefined,
      })
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Support ticket not found.",
          code: "NOT_FOUND",
        },
        {
          status: 404,
          headers: NO_STORE,
        }
      );
    }

    /*
     * SAVE MESSAGE
     */
    await adminDb.collection("supportMessages").add({
      ticketId,
      // Denormalised for the read rule: a thread then costs one read per
      // message instead of an extra get() of the parent ticket per message.
      customerId: ticketData.customerId ?? null,
      sender,
      message: rawMessage,

      createdAt: FieldValue.serverTimestamp(),
    });

    /*
     * UPDATE UNREAD STATE
     *
     * This preserves the same behaviour
     * as sendSupportMessage() in firestore.ts.
     */
    await ticketRef.update({
      updatedAt: FieldValue.serverTimestamp(),

      adminUnread: sender === "customer",

      customerUnread: sender === "admin",
    });

    /*
     * Only an ADMIN reply should notify
     * the customer externally.
     */
    if (sender === "admin") {
      try {
        const requestId = ticketData.requestId as string | undefined;

        const customerId = ticketData.customerId as string | undefined;

        let customerName = "Customer" as string;

        /*
         * Get request/customer information.
         */
        if (requestId) {
          try {
            const requestSnapshot = await adminDb
              .collection("requests")
              .doc(requestId)
              .get();

            const requestData = requestSnapshot.data() as
              Record<string, unknown> | undefined;

            const shippingAddress = requestData?.shippingAddress as
              { firstName?: string } | undefined;

            customerName =
              (typeof requestData?.customerName === "string" &&
                requestData.customerName) ||
              (typeof shippingAddress?.firstName === "string" &&
                shippingAddress.firstName) ||
              "Customer";
          } catch (error) {
            console.error(
              "Unable to load request for support notification:",
              error
            );
          }
        }

        let notificationPreferences:
          | {
              categories?: Record<string, unknown>;
              channels?: {
                whatsapp?: boolean | { consentedAt?: string; phone?: string };
              };
            }
          | undefined;

        if (customerId) {
          try {
            const userSnapshot = await adminDb
              .collection("users")
              .doc(customerId)
              .get();

            const rawData = userSnapshot.data() as
              | {
                  preferences?: {
                    notifications?: {
                      categories?: Record<string, unknown>;
                      channels?: {
                        whatsapp?:
                          boolean | { consentedAt?: string; phone?: string };
                      };
                    };
                  };
                }
              | undefined;

            notificationPreferences = rawData?.preferences?.notifications;
          } catch (error) {
            console.error(
              "Unable to load support notification preferences:",
              error
            );
          }
        }

        const supportEnabled =
          notificationPreferences?.categories?.support !== false;

        const whatsappPreference = notificationPreferences?.channels?.whatsapp;

        // A channel is only usable when it is the consent object with a
        // recorded opt-in; a bare boolean carries no phone number.
        const whatsappPhone =
          whatsappPreference &&
          typeof whatsappPreference === "object" &&
          whatsappPreference.consentedAt
            ? (whatsappPreference.phone ?? "")
            : "";

        await sendNotification({
          userId: customerId ?? "",

          requestId: requestId ?? "",

          title: "Support Update",

          message: "ShipIN Support has replied to your ticket.",

          type: "support",
          category: "support",

          channels: {
            inApp: true,

            email: true,

            whatsapp: Boolean(supportEnabled && whatsappPhone),
          },

          ...(supportEnabled && whatsappPhone
            ? {
                whatsapp: {
                  templateName: WHATSAPP_TEMPLATES.supportUpdate,

                  languageCode: "en",

                  components: [
                    {
                      type: "body",

                      parameters: [
                        {
                          type: "text",
                          text: customerName,
                        },
                        {
                          type: "text",
                          text:
                            (typeof ticketData.ticketNumber === "string" &&
                              ticketData.ticketNumber) ||
                            ticketId,
                        },
                      ],
                    },
                  ],
                },
              }
            : {}),
        });
      } catch (error) {
        /*
         * Support message has already
         * been successfully saved.
         *
         * Notification failure must not
         * make the reply fail.
         */
        console.error("Support notification failed:", error);
      }
    }

    return NextResponse.json(
      { success: true },
      { status: 200, headers: NO_STORE }
    );
  }
);
