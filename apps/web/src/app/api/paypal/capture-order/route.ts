/** `POST /api/paypal/capture-order` — turn a PayPal approval into a paid request.
 *
 * HTTP handler only — all business logic moved to @/lib/paypal services.
 */

import { NextRequest, NextResponse } from "next/server";

import { withErrorHandler } from "@/utils/errors";
import type { DocumentReference } from "firebase-admin/firestore";

import { requireAuthWithProfile } from "@/lib/auth";
import { adminDb } from "@/lib/firebaseAdmin";
import { claimCapture, releaseCaptureClaim } from "@/lib/paypal/captureClaim";
import { capturePayPalPayment } from "@/lib/paypal/capturePayPalPayment";
import {
  settleMainPayment,
  settleAdditionalItemPayment,
} from "@/lib/paypal/settlement";
import { deliverNotificationOutboxEntry } from "@/lib/notifications/outbox";
import { roundMoney, sameCents, toNumber } from "@/lib/paypal/amounts";
import { mainPaymentStatusError } from "@/lib/paypal/requestPaymentState";
import { captureOrderBodySchema, readAndValidateBody } from "@/lib/validation";
import { captureServerError } from "@/lib/errorTracking";

const fail = (failure: { error: string; status: number }) =>
  NextResponse.json(
    { success: false, error: failure.error },
    { status: failure.status }
  );

/**
 * Every 5xx this route answers is tracked with one machine code, so the
 * error-watch cron can apply a threshold to a single number instead of trying
 * to recognise outages from message text. 4xx responses stay uncounted: a
 * validation refusal or an App Check rejection is the route working.
 */
function trackCapture5xx(status: number, stage: string, detail: string): void {
  if (status < 500) return;

  void captureServerError(new Error(detail), {
    category: "payment-settlement",
    severity: "error",
    code: "PAYPAL_CAPTURE_ORDER_5XX",
    context: { stage, status },
  });
}

export const POST = withErrorHandler(async (request: NextRequest) => {
  // --- 1. Authenticate the caller ---
  const auth = await requireAuthWithProfile(request);
  if (auth instanceof NextResponse) return auth;

  let captureSettled = false;
  let paymentOrderRef: DocumentReference | undefined;

  try {
    const parsed = await readAndValidateBody(request, captureOrderBodySchema);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error },
        { status: 400 }
      );
    }

    const { requestId, orderID, amount, paymentType, additionalItemRequestId } =
      parsed.data;

    if (paymentType === "additional_item" && !additionalItemRequestId) {
      return NextResponse.json(
        { success: false, error: "Additional item request ID is required." },
        { status: 400 }
      );
    }

    // --- 3. Load the request ---
    const requestRef = adminDb.collection("requests").doc(requestId);
    const requestSnapshot = await requestRef.get();

    if (!requestSnapshot.exists) {
      return NextResponse.json(
        { success: false, error: "Request not found." },
        { status: 404 }
      );
    }

    const requestData = requestSnapshot.data();

    if (!requestData) {
      return NextResponse.json(
        { success: false, error: "Request data not found." },
        { status: 404 }
      );
    }

    // --- 4. Load the payment order ShipIN stored for this PayPal order ---
    paymentOrderRef = adminDb.collection("paypalPaymentOrders").doc(orderID);

    const paymentOrderSnapshot = await paymentOrderRef.get();

    if (!paymentOrderSnapshot.exists) {
      return NextResponse.json(
        {
          success: false,
          error: "PayPal payment order could not be verified.",
        },
        { status: 403 }
      );
    }

    const paymentOrder = paymentOrderSnapshot.data();

    if (!paymentOrder) {
      return NextResponse.json(
        {
          success: false,
          error: "PayPal payment order data could not be verified.",
        },
        { status: 403 }
      );
    }

    // --- 5. The order must be for this request, this payment type, this item ---
    // A mismatched requestId answers the same 404 a missing request got in
    // step 3: a 403 here would let a caller with a valid order probe which
    // request ids exist.
    if (paymentOrder.requestId !== requestId) {
      return NextResponse.json(
        {
          success: false,
          error: "Request not found.",
        },
        { status: 404 }
      );
    }

    if (paymentOrder.paymentType !== paymentType) {
      return NextResponse.json(
        {
          success: false,
          error: "Payment type does not match the PayPal order.",
        },
        { status: 403 }
      );
    }

    if (
      (paymentOrder.additionalItemRequestId || null) !==
      (additionalItemRequestId || null)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Additional item payment does not match the PayPal order.",
        },
        { status: 403 }
      );
    }

    // --- 6. …and for this caller ---
    // Same 404 as steps 3 and 5: ownership failures never confirm that the
    // request exists. The payment-order owner and the request owner must be
    // the same account as the caller -- a cross-document invariant can()
    // cannot express, so it stays explicit here.
    const requestUserId = requestData.userId;
    const paymentOrderUserId = paymentOrder.userId;

    if (
      !requestUserId ||
      !paymentOrderUserId ||
      requestUserId !== paymentOrderUserId ||
      requestUserId !== auth.profile.uid
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Request not found.",
        },
        { status: 404 }
      );
    }

    // --- 7. Idempotency: a completed order is a success, not a second charge ---
    if (paymentOrder.status === "completed") {
      return NextResponse.json({
        success: true,
        alreadyCompleted: true,
        paymentType,
        captureId: paymentOrder.captureId || null,
      });
    }

    if (paymentType === "main") {
      const statusError = mainPaymentStatusError(requestData.status);
      if (statusError) {
        return NextResponse.json(
          {
            success: false,
            error: statusError,
            code: "REQUEST_NOT_PAYABLE",
          },
          { status: 409 }
        );
      }
    }

    // --- 8. What the browser paid must be what ShipIN stored ---
    const expectedPayPalAmount = roundMoney(
      toNumber(paymentOrder.paypalAmount)
    );

    if (!sameCents(roundMoney(amount), expectedPayPalAmount)) {
      return NextResponse.json(
        {
          success: false,
          error: "The PayPal payment amount could not be verified.",
        },
        { status: 400 }
      );
    }

    if (roundMoney(paymentOrder.totalRequired) <= 0) {
      return NextResponse.json(
        { success: false, error: "The stored payment calculation is invalid." },
        { status: 400 }
      );
    }

    // --- 9. One attempt at a time ---
    const claim = await claimCapture(paymentOrderRef);

    if (claim === "completed") {
      return NextResponse.json({
        success: true,
        alreadyCompleted: true,
        paymentType,
        captureId: paymentOrder.captureId || null,
      });
    }

    if (claim === "busy") {
      return NextResponse.json(
        {
          success: false,
          inProgress: true,
          error:
            "This payment is already being processed. Please wait a moment and refresh.",
        },
        { status: 409 }
      );
    }

    // --- 10. Capture at PayPal ---
    const captured = await capturePayPalPayment({
      orderID,
      requestId,
      expectedPayPalAmount,
    });

    if (!captured.ok) {
      const status = captured.status ?? 400;
      const detail =
        captured.error || "Unable to process payment. Please try again.";
      trackCapture5xx(status, "capture_paypal", detail);
      return NextResponse.json(
        {
          success: false,
          error: detail,
          /*
           * PayPal's own issue code when it gave one (INSTRUMENT_DECLINED,
           * ORDER_NOT_APPROVED): the same code PayPal's checkout shows
           * shoppers, so it is safe to expose, and it lets a failed capture
           * be diagnosed from outside the server - which is exactly what the
           * synthetic checkout needs when the sandbox refuses an approval.
           */
          ...(captured.code ? { code: captured.code } : {}),
        },
        { status }
      );
    }

    const { captureId, capturedAmount, capturedCurrency } = captured;

    // --- 11. Settle the payment ---
    // Assigns the flag declared above the try: `finally` reads it, and a
    // redeclaration here would silently keep that one false forever.
    if (paymentType === "additional_item") {
      const settlement = await settleAdditionalItemPayment({
        requestRef,
        paymentOrderRef,
        additionalItemRequestId: additionalItemRequestId as string,
        orderID,
        captureId,
        capturedAmount,
        capturedCurrency,
      });

      if (!settlement.ok) {
        const status = settlement.status ?? 500;
        const detail = settlement.error || "Settlement failed";
        trackCapture5xx(status, "settle_additional_item", detail);
        return fail({ error: detail, status });
      }

      captureSettled = true;

      return NextResponse.json({
        success: true,
        paymentType: "additional_item",
        additionalItemRequestId,
        captureId,
        amountPaid: capturedAmount,
        paymentMethod: "paypal",
      });
    }

    const settlement = await settleMainPayment({
      requestRef,
      paymentOrderRef,
      paymentOrder,
      requestId,
      orderID,
      captureId,
      capturedAmount,
      capturedCurrency,
      expectedPayPalAmount,
    });

    if (!settlement.ok) {
      const status = settlement.status ?? 500;
      const detail = settlement.error || "Settlement failed";
      trackCapture5xx(status, "settle_main", detail);
      return fail({ error: detail, status });
    }

    captureSettled = true;

    // --- 12. Deliver the receipt the settlement queued ---
    // `settleMainPayment` writes it in the settlement transaction, so a failed
    // send leaves it for the outbox cron instead of losing it. The helper never
    // throws, so a mail outage cannot turn a paid request into a 500.
    if (settlement.notificationOutboxRef) {
      await deliverNotificationOutboxEntry(settlement.notificationOutboxRef);
    }

    return NextResponse.json({
      success: true,
      paymentType: "main",
      captureId,
      paymentMethod: settlement.paymentMethod,
      paypalAmount: capturedAmount,
      walletAmount: settlement.walletApplied,
      totalAmount: settlement.totalRequired,
    });
  } catch (error) {
    console.error("PayPal capture order route error:", error);
    trackCapture5xx(
      500,
      "unhandled_exception",
      error instanceof Error ? error.message : String(error)
    );

    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  } finally {
    // Every path that did not settle hands the claim back, so the customer can
    // press "pay" again instead of waiting out the lease.
    if (!captureSettled && paymentOrderRef) {
      // A release failure must never replace the response or error the handler
      // already produced, so it is contained here.
      try {
        await releaseCaptureClaim(paymentOrderRef);
      } catch (error) {
        console.error("Could not release the PayPal capture claim:", error);
      }
    }
  }
});
