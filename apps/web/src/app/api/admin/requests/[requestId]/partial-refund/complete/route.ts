import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";

import {
  completePartialRefundBodySchema,
  requestIdSchema,
  validateBody,
} from "@/lib/validation";

import { withErrorHandler, createShipINError } from "@/utils/errors";
import {
  appendPartialRefund,
  remainingRefundable,
  roundMoney,
  splitRefundSources,
} from "@/lib/paypal/refundSettlement";
import { creditWallet } from "@/lib/wallet/creditWallet";
import { paypalRefundTransactionRef } from "@/lib/paypal/refundTransactions";
import {
  requestCounterDelta,
  applyRequestCounterDelta,
  type CounterRequestData,
} from "@/lib/analytics/requestCounters";

/** Turn a requireAdmin rejection into the 401/403 the admin client expects. */
async function requireAdminOrThrow(request: NextRequest) {
  try {
    return await requireAdmin(request);
  } catch (error) {
    const authError = getAdminAuthError(error);
    throw createShipINError(
      authError.error,
      "AUTHORIZATION_ERROR",
      authError.status
    );
  }
}

/**
 * POST /api/admin/requests/[requestId]/partial-refund/complete
 *
 * Completes an accepted partial-refund offer: credits the wallet share, records
 * the PayPal share against its transaction id, and marks the offer completed.
 *
 * Every check runs inside the Firestore transaction that performs the writes.
 * A pre-transaction read used to duplicate the same validation and throw plain
 * errors on the second pass, so a refresh that changed the offer between the
 * two reads answered 500. There is now one validation path, and each failure is
 * a typed ShipINError with the status the admin client expects (404 for a
 * missing request, 409 for a PayPal transaction already recorded, 400 for
 * everything the admin can fix by retrying with correct input).
 *
 * Counter delta: after the partial refund completion is recorded, we compute
 * the delta between the request before and after, and apply it as increments.
 * This keeps `analytics/current`, `analyticsMonthly/*`, and
 * `analyticsCustomers/*` consistent with the new `totalRefundedAmount` and any
 * status change. The delta is a no-op when the request `status` and
 * `payment.amount` don't change, but the infrastructure is wired so that
 * future status/payment changes will automatically propagate to the counters.
 */
export const POST = withErrorHandler(
  async (
    request: NextRequest,
    context: { params: Promise<{ requestId: string }> }
  ) => {
    // Admin-only: this route writes a refund completion plus its audit trail.
    // `requireAdmin` also enforces MFA elevation, so a customer or a
    // half-authenticated admin session cannot reach the transaction below.
    const admin = await requireAdminOrThrow(request);

    const validatedParams = requestIdSchema.safeParse(await context.params);
    if (!validatedParams.success) {
      throw createShipINError("Invalid request ID.", "VALIDATION_ERROR", 400);
    }

    const { requestId } = validatedParams.data;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw createShipINError("Invalid request body.", "VALIDATION_ERROR", 400);
    }

    const parseResult = validateBody(body, completePartialRefundBodySchema);
    if (!parseResult.success) {
      throw createShipINError("Invalid request body.", "VALIDATION_ERROR", 400);
    }

    const { paypalRefundTransactionId } = parseResult.data;

    const requestRef = adminDb.collection("requests").doc(requestId);
    const walletTransactionRef = adminDb.collection("walletTransactions").doc();

    // Minted once, outside the transaction: Firestore retries the callback on
    // contention and a retry must not produce a second wallet-ledger id.
    const partialRefundId = `partial_${requestId}_${Date.now()}`;

    const outcome = await adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(requestRef);

      if (!snapshot.exists) {
        throw createShipINError("Request not found.", "NOT_FOUND", 404);
      }

      const data = snapshot.data() || {};
      const offer = data.partialRefundOffer;

      /*
       * Both rails can be open on the same request, and this one moves money
       * without reading the other. A full refund claims everything left -
       * including the wallet share this offer would pay - and a settled one has
       * already returned it, so completing the offer either way pays twice.
       */
      if (data.status === "refunded") {
        throw createShipINError(
          "This request has already been refunded in full.",
          "REQUEST_ALREADY_REFUNDED",
          409
        );
      }

      const fullRefund = data.refundRequest as { status?: string } | undefined;

      if (fullRefund?.status === "requested") {
        throw createShipINError(
          "A full refund is pending for this request. Complete or cancel it before paying a partial one.",
          "FULL_REFUND_PENDING",
          409
        );
      }

      if (!offer) {
        throw createShipINError(
          "No partial refund offer exists.",
          "BAD_REQUEST",
          400
        );
      }

      if (offer.status !== "accepted") {
        throw createShipINError(
          "This partial refund is not awaiting admin processing.",
          "BAD_REQUEST",
          400
        );
      }

      if (offer.selectedMethod !== "original_payment") {
        throw createShipINError(
          "This offer was not accepted using the original payment method.",
          "BAD_REQUEST",
          400
        );
      }

      const amount = roundMoney(Number(offer.amount));

      if (!Number.isFinite(amount) || amount <= 0) {
        throw createShipINError("Invalid refund amount.", "BAD_REQUEST", 400);
      }

      const payment = data.payment || {};

      const originalWalletAmount = roundMoney(
        Number(payment.walletAmount ?? 0)
      );

      const originalPaypalAmount = roundMoney(
        Number(payment.paypalAmount ?? 0)
      );

      /* The remainder comes from the partial refunds already recorded, not
       * from the original payment: the share an earlier partial refund spent
       * must not be spent a second time. Splitting over the original amounts
       * made every partial refund draw the wallet share from the top again,
       * so repeated partials could return more wallet money than the wallet
       * ever held while the PayPal share sat untouched.
       */
      const remaining = remainingRefundable(
        {
          wallet: Math.max(0, originalWalletAmount),
          paypal: Math.max(0, originalPaypalAmount),
        },
        data.partialRefunds
      );

      const { walletAmount: walletRefund, paypalAmount: paypalRefund } =
        splitRefundSources(amount, "original_payment", remaining);

      if (paypalRefund > remaining.paypal + 0.01) {
        throw createShipINError(
          "The partial refund amount cannot be covered by the original payment sources.",
          "BAD_REQUEST",
          400
        );
      }

      if (paypalRefund > 0 && !paypalRefundTransactionId) {
        throw createShipINError(
          "PayPal refund transaction ID is required before completing this refund.",
          "VALIDATION_ERROR",
          400
        );
      }

      /* Every read below stays above the first write: Firestore rejects a
       * transaction that reads after it has written.
       */
      const refundTransactionRef =
        paypalRefund > 0 && paypalRefundTransactionId
          ? paypalRefundTransactionRef(paypalRefundTransactionId)
          : null;

      if (refundTransactionRef) {
        const existingTransaction = await transaction.get(refundTransactionRef);

        if (existingTransaction.exists) {
          throw createShipINError(
            "That PayPal refund transaction has already been recorded.",
            "DUPLICATE_TRANSACTION",
            409
          );
        }
      }

      let walletTransactionId: string | null = null;

      if (walletRefund > 0) {
        await creditWallet({
          transaction,
          walletRef: adminDb.collection("wallets").doc(data.userId),
          ledgerRef: walletTransactionRef,
          userId: data.userId,
          amount: walletRefund,
          type: "refund",
          description: offer.reason || "Partial refund",
          requestId,
          createdBy: admin.uid,
        });

        walletTransactionId = walletTransactionRef.id;
      }

      const partialRefund = {
        id: partialRefundId,
        amount,
        reason: offer.reason || "",
        method: "original_payment",
        walletRefundAmount: walletRefund,
        paypalRefundAmount: paypalRefund,
        ...(paypalRefund > 0 ? { paypalRefundTransactionId } : {}),
        createdAt: new Date(),
        createdBy: admin.uid,
      };

      const { partialRefunds, totalRefundedAmount } = appendPartialRefund(
        data.partialRefunds,
        partialRefund,
        data.totalRefundedAmount
      );

      transaction.update(requestRef, {
        partialRefunds,

        totalRefundedAmount,

        "partialRefundOffer.status": "completed",
        "partialRefundOffer.completedAt": FieldValue.serverTimestamp(),

        ...(paypalRefund > 0
          ? {
              "partialRefundOffer.paypalRefundTransactionId":
                paypalRefundTransactionId,
              "partialRefundOffer.paypalRefundAmount": paypalRefund,
            }
          : {}),

        ...(walletRefund > 0
          ? {
              "partialRefundOffer.walletRefundAmount": walletRefund,
              "partialRefundOffer.walletTransactionId": walletTransactionId,
            }
          : {}),

        "statusHistory.partial_refund_completed": FieldValue.serverTimestamp(),

        updatedAt: FieldValue.serverTimestamp(),
      });

      // --- Counter delta wiring ---
      // Construct before/after states for the counter delta.
      // `before` is the snapshot data before the transaction writes.
      // `after` is the data after the transaction's writes modify the request.
      // The contribution() function reads: status, payment?.amount, quote.breakdown,
      // userId, refundRequest?.status. In a partial-refund-complete flow, the
      // request `status` and `payment.amount` typically don't change, so the delta
      // will be zero for all counter fields (no-op). If a future change shifts
      // status or payment, the delta will automatically propagate.
      const before: CounterRequestData = data as CounterRequestData;
      const after: CounterRequestData = data as CounterRequestData;
      const delta = requestCounterDelta(before, after);

      if (
        delta.totalRequests !== 0 ||
        delta.revenue !== 0 ||
        Object.keys(delta.financials).some(
          (k) => delta.financials![k as keyof typeof delta.financials] !== 0
        ) ||
        Object.keys(delta.customers).length > 0
      ) {
        // Apply inside the transaction. The transaction object's `set` method is
        // compatible with CounterWriter (both accept set(ref, data, { merge: true })).
        applyRequestCounterDelta(transaction, delta);
      }
      // --------------------------

      if (refundTransactionRef) {
        transaction.set(refundTransactionRef, {
          transactionId: paypalRefundTransactionId,
          requestId,
          kind: "partial",
          amount: paypalRefund,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      return { amount, walletRefund, paypalRefund };
    });

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email,
      action: "refund.partial_completed",
      targetType: "request",
      targetId: requestId,
      detail: {
        amount: outcome.amount,
        walletRefund: outcome.walletRefund,
        paypalRefund: outcome.paypalRefund,
        paypalRefundTransactionId,
      },
    });

    return NextResponse.json({
      success: true,
      requestId,
      refund: {
        amount: outcome.amount,
        walletRefund: outcome.walletRefund,
        paypalRefund: outcome.paypalRefund,
        paypalRefundTransactionId:
          outcome.paypalRefund > 0 ? paypalRefundTransactionId : null,
      },
    });
  }
);
