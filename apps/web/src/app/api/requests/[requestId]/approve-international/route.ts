import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAuthWithProfile } from "@/lib/auth";
import { deniedByPolicy } from "@/lib/policyGuard";
import { requestIdSchema } from "@/lib/validation";
import { withErrorHandler } from "@/utils/errors";

/**
 * POST /api/requests/[requestId]/approve-international
 *
 * The customer's own approval action: when they chose the "approval"
 * shipping preference and the package is received at the hub, this moves
 * the request to `ready_for_international_shipping` and starts the storage
 * clock.
 *
 * This used to be a direct browser-side `updateDoc` on `requests` — which
 * the Firestore rules deny to customers (`allow update: if isAdmin()`), so
 * the button on the invoice page failed with a permission error every time.
 * The write belongs to the server: ownership is checked here, the state
 * machine is enforced here, and the rules stay hard.
 */
export const POST = withErrorHandler(
  async (
    request: NextRequest,
    { params }: { params: Promise<{ requestId: string }> }
  ) => {
    const auth = await requireAuthWithProfile(request);
    if (auth instanceof NextResponse) return auth;

    const parsedParams = requestIdSchema.safeParse(await params);

    if (!parsedParams.success) {
      return NextResponse.json(
        { success: false, error: "Invalid request ID." },
        { status: 400 }
      );
    }

    const { requestId } = parsedParams.data;
    const requestRef = adminDb.collection("requests").doc(requestId);

    const snapshot = await requestRef.get();

    if (!snapshot.exists) {
      return NextResponse.json(
        { success: false, error: "Request not found." },
        { status: 404 }
      );
    }

    const data = snapshot.data() ?? {};

    // Ownership per the central policy table (self): a foreign id answers
    // the same 404 a missing request gets.
    if (
      deniedByPolicy(
        "/api/requests/[requestId]/approve-international",
        auth.profile,
        {
          ownerId: data.userId,
        }
      )
    ) {
      return NextResponse.json(
        { success: false, error: "Request not found." },
        { status: 404 }
      );
    }

    const status = data.status as string | undefined;

    if (status !== "warehouse_received") {
      return NextResponse.json(
        {
          success: false,
          error:
            status === "ready_for_international_shipping"
              ? "This shipment is already approved."
              : "Approval is only available once the package is received at the hub.",
        },
        { status: 409 }
      );
    }

    const shippingPreference = data.serviceSelections?.shippingPreference as
      string | undefined;

    // The approval step only exists for customers who asked to approve the
    // international leg themselves; everyone else's request moves on
    // without this gate (the admin route handles that path).
    if (shippingPreference !== "approval") {
      return NextResponse.json(
        {
          success: false,
          error:
            "This request does not wait for your approval before international shipping.",
        },
        { status: 409 }
      );
    }

    try {
      await adminDb.runTransaction(async (transaction) => {
        // Re-read inside the transaction: the status could have moved between
        // the check above and this write (an admin approving concurrently).
        const fresh = await transaction.get(requestRef);
        const freshData = fresh.data() ?? {};

        if (
          (freshData.status as string | undefined) !== "warehouse_received" ||
          (freshData.serviceSelections?.shippingPreference as
            string | undefined) !== "approval"
        ) {
          throw new Error("REQUEST_NOT_APPROVABLE");
        }

        transaction.update(requestRef, {
          status: "ready_for_international_shipping",
          "warehouse.approvedAt": FieldValue.serverTimestamp(),
          storage: { startedAt: FieldValue.serverTimestamp() },
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "REQUEST_NOT_APPROVABLE"
      ) {
        return NextResponse.json(
          {
            success: false,
            error:
              "This shipment is already approved or no longer waiting for you.",
          },
          { status: 409 }
        );
      }
      throw error;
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
