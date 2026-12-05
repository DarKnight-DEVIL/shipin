/**
 * Finish a full refund in one transaction.
 *
 * A refund owes up to two portions: the wallet share, which ShipIN returns
 * itself, and the PayPal share, which an admin returns through PayPal and then
 * records here by transaction id. Both settle through this one function — a
 * wallet-only refund calls it without a PayPal share — so every rule about when
 * a portion may be settled lives in one place.
 *
 * Whichever portions are still outstanding are settled in the caller's
 * transaction, the request closes with them, and the PayPal transaction id is
 * registered in that same commit. A refund can therefore never be left with one
 * portion returned, and a retry of a committed refund is refused as already
 * completed rather than paying twice.
 */

import { FieldValue, type DocumentReference } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { creditWallet } from "@/lib/wallet/creditWallet";
import {
  applyRequestCounterDelta,
  requestCounterDelta,
} from "@/lib/analytics/requestCounters";

import { sameCents } from "./amounts";
import {
  refundCompletionFields,
  refundPortions,
  remainingRefundable,
  roundMoney,
} from "./refundSettlement";
import { paypalRefundTransactionRef } from "./refundTransactions";
import type { PaymentFailure } from "./types";

export interface SettleRefundInput {
  requestRef: DocumentReference;
  /** What PayPal confirmed for the PayPal share; omit for a wallet-only refund. */
  paypal?: { transactionId: string; amount: number };
  /** The ledger document for the wallet credit; minted by the caller. */
  walletTransactionRef: DocumentReference;
  actor: { uid: string; email?: string | null };
}

export type SettleRefundResult =
  | {
      ok: true;
      /** Wallet share credited by this call, 0 when it was already done. */
      walletCredited: number;
      /** PayPal share recorded by this call, 0 for a wallet-only refund. */
      paypalRecorded: number;
    }
  | PaymentFailure;

export async function settleRefund(
  input: SettleRefundInput
): Promise<SettleRefundResult> {
  const { requestRef, paypal } = input;

  let refusal: PaymentFailure | null = null;

  const outcome = await adminDb.runTransaction(async (transaction) => {
    // Every read comes before the first write: the request, the registry entry
    // this transaction id would duplicate, and the wallet the credit will read.
    const snapshot = await transaction.get(requestRef);

    if (!snapshot.exists) {
      refusal = {
        ok: false,
        status: 404,
        error: "Request not found.",
        code: "REQUEST_NOT_FOUND",
      };
      return null;
    }

    const data = snapshot.data() ?? {};
    const refundRequest = data.refundRequest as
      Record<string, unknown> | undefined;

    if (!refundRequest) {
      refusal = {
        ok: false,
        status: 400,
        error: "No refund workflow exists for this request.",
        code: "REFUND_NOT_FOUND",
      };
      return null;
    }

    if (refundRequest.status === "completed") {
      refusal = {
        ok: false,
        status: 400,
        error: "This refund is already completed.",
        code: "REFUND_ALREADY_COMPLETED",
      };
      return null;
    }

    const portions = refundPortions(refundRequest);

    /*
     * The amounts were fixed when the refund was raised. A partial refund
     * recorded since then took money out of the same two sources, and paying
     * these amounts anyway returns it twice — the request is still "purchased"
     * between the partials, so no status check sees it. Recompute what is left
     * and refuse rather than trust a stale figure.
     */
    const payment = (data.payment ?? {}) as Record<string, unknown>;

    if (data.payment) {
      const remaining = remainingRefundable(
        {
          wallet: Math.max(0, Number(payment.walletAmount ?? 0)),
          paypal: Math.max(0, Number(payment.paypalAmount ?? 0)),
        },
        data.partialRefunds
      );

      if (
        portions.walletAmount > remaining.wallet + 0.01 ||
        portions.paypalAmount > remaining.paypal + 0.01
      ) {
        refusal = {
          ok: false,
          status: 409,
          error:
            "A partial refund was recorded after this refund was raised, so its amount is out of date. Raise the refund again to return what is actually left.",
          code: "REFUND_AMOUNT_CHANGED",
        };
        return null;
      }
    }

    let refundAmount = 0;
    let registryRef: DocumentReference | null = null;

    if (paypal) {
      if (portions.paypalAmount <= 0) {
        refusal = {
          ok: false,
          status: 400,
          error: "This refund has no PayPal portion to record.",
          code: "PAYPAL_PORTION_MISSING",
        };
        return null;
      }

      if (portions.paypalDone) {
        refusal = {
          ok: false,
          status: 400,
          error: "The PayPal portion of this refund has already been recorded.",
          code: "PAYPAL_ALREADY_RECORDED",
        };
        return null;
      }

      refundAmount = roundMoney(paypal.amount);

      if (!sameCents(refundAmount, portions.paypalAmount)) {
        refusal = {
          ok: false,
          status: 400,
          error:
            "The recorded PayPal refund must equal the PayPal portion of this refund.",
          code: "REFUND_AMOUNT_MISMATCH",
        };
        return null;
      }

      registryRef = paypalRefundTransactionRef(paypal.transactionId);
      const existingTransaction = await transaction.get(registryRef);

      // Shared with the partial-refund route: the same PayPal refund id cannot
      // settle twice, whichever route records it.
      if (existingTransaction.exists) {
        refusal = {
          ok: false,
          status: 409,
          error: "That PayPal refund transaction has already been recorded.",
          code: "DUPLICATE_TRANSACTION",
        };
        return null;
      }
    } else if (portions.paypalAmount > 0 && !portions.paypalDone) {
      /*
       * A wallet-only call cannot settle a refund that still owes PayPal: it
       * would commit the wallet share and leave the request open, which is the
       * half-settled state this settlement exists to prevent.
       */
      refusal = {
        ok: false,
        status: 400,
        error:
          "This refund also returns money through PayPal. Record the PayPal refund instead, which credits the wallet share in the same transaction.",
        code: "PAYPAL_PORTION_OUTSTANDING",
      };
      return null;
    }

    /*
     * The wallet share is settled here rather than by a separate call. The
     * wallet-credit rail does not apply: it bounds what an admin may add by
     * hand, while this amount is the one the refund already fixed.
     */
    let walletCredited = 0;

    if (!portions.walletDone && portions.walletAmount > 0) {
      if (typeof data.userId !== "string" || !data.userId) {
        throw new Error("Refund request has no owner to credit.");
      }

      await creditWallet({
        transaction,
        walletRef: adminDb.collection("wallets").doc(data.userId),
        ledgerRef: input.walletTransactionRef,
        userId: data.userId,
        amount: portions.walletAmount,
        type: "refund",
        description:
          typeof refundRequest.reason === "string" && refundRequest.reason
            ? refundRequest.reason
            : "Refund",
        requestId: requestRef.id,
        createdBy: input.actor.uid,
      });

      walletCredited = portions.walletAmount;
    }

    transaction.update(requestRef, {
      ...(walletCredited > 0
        ? {
            "refundRequest.walletStatus": "completed",
            "refundRequest.walletCompletedAt": FieldValue.serverTimestamp(),
            "refundRequest.walletTransactionId": input.walletTransactionRef.id,
          }
        : {}),

      ...(paypal
        ? {
            "refundRequest.paypalRefundStatus": "completed",
            "refundRequest.paypalRefundAmount": refundAmount,
            "refundRequest.paypalRefundTransactionId": paypal.transactionId,
            "refundRequest.paypalRefundedAt": FieldValue.serverTimestamp(),
          }
        : {}),

      /*
       * Both portions are returned by this point — just settled, already done,
       * or zero — so the request always closes with them.
       */
      ...refundCompletionFields(),

      updatedAt: FieldValue.serverTimestamp(),
    });

    /*
     * The refund closes the request out of the paid set in this transaction, so
     * the counters lose that money here too.
     */
    applyRequestCounterDelta(
      transaction,
      requestCounterDelta(data, { ...data, status: "refunded" })
    );

    if (paypal && registryRef) {
      transaction.set(registryRef, {
        transactionId: paypal.transactionId,
        requestId: requestRef.id,
        kind: "full",
        amount: refundAmount,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    return { walletCredited, paypalRecorded: refundAmount };
  });

  if (refusal) return refusal;

  if (!outcome) throw new Error("Refund settlement produced no result.");

  return { ok: true, ...outcome };
}
