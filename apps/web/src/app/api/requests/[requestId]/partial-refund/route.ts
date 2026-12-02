import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAuthWithProfile } from "@/lib/auth";
import { deniedByPolicy } from "@/lib/policyGuard";
import {
  customerPartialRefundBodySchema,
  requestIdSchema,
  validateBody,
} from "@/lib/validation";
import { createShipINError, withErrorHandler } from "@/utils/errors";
import { appendPartialRefund, roundMoney } from "@/lib/paypal/refundSettlement";
import { creditWallet } from "@/lib/wallet/creditWallet";

/**
 * POST /api/requests/[requestId]/partial-refund
 *
 * The customer answers an admin's partial-refund offer.
 *
 * Wallet is the instant path, exactly as the UI promises: the amount is
 * credited to their ShipIN wallet in the same transaction that closes the
 * offer, with a matching ledger entry and `totalRefundedAmount` increment.
 * Choosing the original payment method marks the offer accepted; an admin then
 * records the PayPal transaction through the existing completion route, so no
 * customer request can claim money left the business before it did.
 *
 * Every check runs inside the transaction that writes, so two taps or a retry
 * cannot credit the wallet twice.
 */
export const POST = withErrorHandler(
  async (
    request: NextRequest,
    context: { params: Promise<{ requestId: string }> }
  ) => {
    const auth = await requireAuthWithProfile(request);
    if (auth instanceof NextResponse) return auth;

    const parsedParams = requestIdSchema.safeParse(await context.params);
    if (!parsedParams.success) {
      throw createShipINError("Invalid request ID.", "VALIDATION_ERROR", 400);
    }

    const { requestId } = parsedParams.data;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw createShipINError("Invalid request body.", "VALIDATION_ERROR", 400);
    }

    const parsedBody = validateBody(body, customerPartialRefundBodySchema);
    if (!parsedBody.success) {
      throw createShipINError("Invalid request body.", "VALIDATION_ERROR", 400);
    }

    const { preference } = parsedBody.data;
    const uid = auth.profile.uid;

    const requestRef = adminDb.collection("requests").doc(requestId);
    const walletTransactionRef = adminDb.collection("walletTransactions").doc();

    // Minted once, outside the transaction: a Firestore retry must not create a
    // second refund id for the same acceptance.
    const partialRefundId = `partial_${requestId}_${Date.now()}`;

    const outcome = await adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(requestRef);

      if (!snapshot.exists) {
        throw createShipINError("Request not found.", "NOT_FOUND", 404);
      }

      const data = snapshot.data() || {};

      // Ownership per the central policy table (self): a foreign id inside
      // the transaction is the same 404 a missing request gets.
      if (
        deniedByPolicy(
          "/api/requests/[requestId]/partial-refund",
          auth.profile,
          {
            ownerId: data.userId,
          }
        )
      ) {
        throw createShipINError("Request not found.", "NOT_FOUND", 404);
      }

      const offer = data.partialRefundOffer;

      if (!offer) {
        throw createShipINError(
          "No partial refund offer exists.",
          "BAD_REQUEST",
          400
        );
      }

      if (offer.status !== "offered") {
        throw createShipINError(
          "This partial refund offer is no longer available.",
          "BAD_REQUEST",
          400
        );
      }

      const amount = roundMoney(Number(offer.amount));

      if (!Number.isFinite(amount) || amount <= 0) {
        throw createShipINError("Invalid refund amount.", "BAD_REQUEST", 400);
      }

      if (preference === "original_payment") {
        transaction.update(requestRef, {
          "partialRefundOffer.status": "accepted",
          "partialRefundOffer.selectedMethod": "original_payment",
          "partialRefundOffer.selectedAt": FieldValue.serverTimestamp(),

          "statusHistory.partial_refund_accepted": FieldValue.serverTimestamp(),

          updatedAt: FieldValue.serverTimestamp(),
        });

        return { status: "accepted" as const, amount };
      }

      /* The wallet credit reads the balance, so it comes after every other read. */
      await creditWallet({
        transaction,
        walletRef: adminDb.collection("wallets").doc(uid),
        ledgerRef: walletTransactionRef,
        userId: uid,
        amount,
        type: "refund",
        description: offer.reason || "Partial refund",
        requestId,
        createdBy: uid,
      });

      const { partialRefunds, totalRefundedAmount } = appendPartialRefund(
        data.partialRefunds,
        {
          id: partialRefundId,
          amount,
          reason: offer.reason || "",
          method: "wallet",
          walletRefundAmount: amount,
          paypalRefundAmount: 0,
          walletTransactionId: walletTransactionRef.id,
          createdAt: new Date(),
          createdBy: uid,
        },
        data.totalRefundedAmount
      );

      transaction.update(requestRef, {
        partialRefunds,

        totalRefundedAmount,

        "partialRefundOffer.status": "completed",
        "partialRefundOffer.completedAt": FieldValue.serverTimestamp(),
        "partialRefundOffer.selectedMethod": "wallet",
        "partialRefundOffer.walletRefundAmount": amount,
        "partialRefundOffer.walletTransactionId": walletTransactionRef.id,

        "statusHistory.partial_refund_completed": FieldValue.serverTimestamp(),

        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        status: "completed" as const,
        amount,
        walletTransactionId: walletTransactionRef.id,
      };
    });

    return NextResponse.json({
      success: true,
      requestId,
      offer: {
        id: partialRefundId,
        amount: outcome.amount,
        status: outcome.status,
        selectedMethod: preference,
      },
    });
  }
);
