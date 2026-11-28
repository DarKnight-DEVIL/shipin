/**
 * Finish a full refund in one transaction.
 *
 * A full refund owes the customer two portions: the wallet share, which ShipIN
 * returns itself, and the PayPal share, which an admin returns through PayPal
 * and then records here by transaction id. They used to be two endpoints — a
 * wallet credit and a PayPal record — and a refund was "finished" only when an
 * admin had called both and then a third one to close it. Every step in between
 * was a refund left half-done: the customer's wallet credited with the request
 * still standing at `refund_requested`, or the PayPal money returned with no
 * wallet credit.
 *
 * So one call does all of it, atomically. Whichever portions are still
 * outstanding are settled in the same Firestore transaction, the request closes
 * with them, and the PayPal transaction id is registered against the request in
 * that commit — a retry after a crash sees the completed refund and changes
 * nothing.
 */

import { FieldValue, type DocumentReference } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { creditWallet } from "@/lib/wallet/creditWallet";

import { sameCents } from "./amounts";
import {
  refundCompletionFields,
  refundPortions,
  roundMoney,
} from "./refundSettlement";
import { paypalRefundTransactionRef } from "./refundTransactions";
import type { PaymentFailure } from "./types";

export interface SettleRefundInput {
  requestRef: DocumentReference;
  requestId: string;
  /** What PayPal confirmed for the PayPal share of this refund. */
  paypal: { transactionId: string; amount: number };
  /** The ledger document for the wallet credit; minted by the caller. */
  walletTransactionRef: DocumentReference;
  actor: { uid: string; email?: string | null };
}

export type SettleRefundResult =
  | {
      ok: true;
      /** Wallet share credited by this call, 0 when it was already done. */
      walletCredited: number;
      /** PayPal share recorded by this call. */
      paypalRecorded: number;
      /** Every portion is returned after this call, so the request was closed. */
      settled: boolean;
    }
  | PaymentFailure;

export async function settleRefund(
  input: SettleRefundInput
): Promise<SettleRefundResult> {
  const { requestRef, requestId, paypal } = input;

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
      | Record<string, unknown>
      | undefined;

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

    const refundAmount = roundMoney(paypal.amount);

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

    const registryRef = paypalRefundTransactionRef(paypal.transactionId);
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

    /*
     * The wallet share is settled here rather than by a separate call, which is
     * the whole point: a refund cannot be left with its PayPal side recorded
     * and the customer's wallet still owed.
     *
     * `WALLET_CREDIT_MAX` does not apply: it is a rail on what an admin may add
     * by hand, while this amount is the one the refund already fixed. The
     * admin credit route exempts refunds for the same reason.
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
        requestId,
        createdBy: input.actor.uid,
        createdByEmail: input.actor.email ?? null,
      });

      walletCredited = portions.walletAmount;
    }

    const after = refundPortions({
      ...refundRequest,
      ...(walletCredited > 0 ? { walletStatus: "completed" } : {}),
      paypalRefundStatus: "completed",
    });

    transaction.update(requestRef, {
      ...(walletCredited > 0
        ? {
            "refundRequest.walletStatus": "completed",
            "refundRequest.walletCompletedAt": FieldValue.serverTimestamp(),
            "refundRequest.walletTransactionId": input.walletTransactionRef.id,
          }
        : {}),

      "refundRequest.paypalRefundStatus": "completed",
      "refundRequest.paypalRefundAmount": refundAmount,
      "refundRequest.paypalRefundTransactionId": paypal.transactionId,
      "refundRequest.paypalRefundedAt": FieldValue.serverTimestamp(),

      ...(after.settled ? refundCompletionFields() : {}),

      updatedAt: FieldValue.serverTimestamp(),
    });

    transaction.set(registryRef, {
      transactionId: paypal.transactionId,
      requestId,
      kind: "full",
      amount: refundAmount,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { walletCredited, paypalRecorded: refundAmount, settled: after.settled };
  });

  if (refusal) return refusal;

  if (!outcome) throw new Error("Refund settlement produced no result.");

  return { ok: true, ...outcome };
}
