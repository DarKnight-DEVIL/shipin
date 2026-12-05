/**
 * Settle a main-quote payment that PayPal has already captured.
 *
 * The money side of a capture: prove the stored calculation still adds up
 * (total = wallet + PayPal), then mark the request paid and the PayPal order
 * complete in one transaction, deducting the wallet part and writing its ledger
 * entry from inside it.
 *
 * The transaction re-reads the payment order because the capture call between
 * the first read and this write is slow enough for another attempt to finish
 * first; finding it already `completed` is a no-op rather than a double charge.
 *
 * It also queues the customer's "payment received" notification in that same
 * transaction, and returns the row for the caller to deliver immediately. Every
 * path that settles a main payment goes through here — the browser capture, the
 * sweep and the PayPal webhook — so the receipt cannot be lost by a caller that
 * forgets to send one, or by a send that fails after the money was committed,
 * and there is one copy of the rules that decide when money may move.
 */

import {
  FieldValue,
  type DocumentData,
  type DocumentReference,
} from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import {
  enqueueNotification,
  NOTIFICATION_OUTBOX_COLLECTION,
  paymentReceivedOutboxId,
} from "@/lib/notifications/outbox";

import { roundMoney, sameCents, toNumber } from "./amounts";
import { buildPaymentReceivedNotification } from "./paymentReceivedNotification";
import {
  isMinor,
  minorFromStored,
  storedMinor,
  subtractMinor,
} from "@/lib/money";
import {
  applyRequestCounterDelta,
  requestCounterDelta,
} from "@/lib/analytics/requestCounters";
import { mainPaymentStatusError } from "./requestPaymentState";
import { balanceFields, ledgerFields, reservedFields } from "@/lib/moneyMode";
import type { PaymentFailure } from "./types";
import {
  deleteConsumedWalletHold,
  reservedAfterReleaseMinor,
  WALLET_HOLDS_COLLECTION,
} from "./walletHolds";

export interface MainPaymentSettlementInput {
  requestRef: DocumentReference;
  paymentOrderRef: DocumentReference;
  paymentOrder: DocumentData;
  requestId: string;
  orderID: string;
  captureId: string;
  capturedAmount: number;
  capturedCurrency: string;
  /** The amount stored on the payment order when it was created. */
  expectedPayPalAmount: number;
}

export type MainPaymentSettlementResult =
  | {
      ok: true;
      paymentMethod: "paypal" | "wallet_and_paypal";
      walletApplied: number;
      totalRequired: number;
      baseAmount: number;
      /**
       * The queued receipt, present only when this call did the settling. Callers
       * deliver it now and otherwise leave it to the outbox cron.
       */
      notificationOutboxRef?: DocumentReference;
    }
  | PaymentFailure;

export async function settleMainPayment({
  requestRef,
  paymentOrderRef,
  paymentOrder,
  requestId,
  orderID,
  captureId,
  capturedAmount,
  capturedCurrency,
  expectedPayPalAmount,
}: MainPaymentSettlementInput): Promise<MainPaymentSettlementResult> {
  const walletApplied = roundMoney(toNumber(paymentOrder.walletApplied));
  const totalRequired = roundMoney(toNumber(paymentOrder.totalRequired));
  const baseAmount = roundMoney(toNumber(paymentOrder.baseAmount));

  if (baseAmount <= 0 || totalRequired <= 0) {
    return {
      ok: false,
      status: 400,
      error: "The stored payment calculation is invalid.",
    };
  }

  /*
   * Total required − wallet applied must be exactly the PayPal amount. A browser
   * that sent the right amount for a different quote cannot slip through here.
   *
   * Rounding the difference is safe, not sloppy: both operands were ingested
   * through `moneySchema`, so each has at most 2 decimals, and the exact
   * difference of two 2-decimal values has at most 2 decimals too. The float
   * representation error (~1e-14) is nine orders below the 0.005 rounding
   * boundary, so `roundMoney` removes only representation noise and can never
   * round a real discrepancy into a match — a genuine mismatch differs by at
   * least a whole cent and survives `sameCents` below.
   */
  const calculatedPayPalAmount = roundMoney(totalRequired - walletApplied);

  if (!sameCents(calculatedPayPalAmount, expectedPayPalAmount)) {
    console.error("Stored payment calculation mismatch:", {
      baseAmount,
      totalRequired,
      walletApplied,
      calculatedPayPalAmount,
      expectedPayPalAmount,
      orderID,
    });

    return {
      ok: false,
      status: 400,
      error: "The stored payment calculation could not be verified.",
    };
  }

  const expectedCurrency = String(paymentOrder.currency ?? "USD").toUpperCase();
  if (capturedCurrency.toUpperCase() !== expectedCurrency) {
    return {
      ok: false,
      status: 400,
      error: "The captured currency does not match this payment order.",
    };
  }

  /*
   * The capture itself must be the amount the order asked for. The browser and
   * webhook paths assert this before calling; asserting here makes the sweep
   * inherit it too, so a partial capture or a dashboard-side adjustment can
   * never be recorded as a full payment (amountPaid = totalRequired beside a
   * smaller paypalAmount, with the shortfall never billed).
   */
  if (!sameCents(capturedAmount, expectedPayPalAmount)) {
    console.error("Captured amount does not match the payment order:", {
      orderID,
      captureId,
      expectedPayPalAmount,
      capturedAmount,
    });

    return {
      ok: false,
      status: 400,
      error: "The captured amount does not match this payment order.",
    };
  }

  /*
   * Server-side only: the browser never decides how the payment was split.
   */
  const paymentMethod: "paypal" | "wallet_and_paypal" =
    walletApplied > 0 ? "wallet_and_paypal" : "paypal";

  const walletRef = adminDb.collection("wallets").doc(paymentOrder.userId);
  const holdRef =
    typeof paymentOrder.walletHoldId === "string" && paymentOrder.walletHoldId
      ? adminDb
          .collection(WALLET_HOLDS_COLLECTION)
          .doc(paymentOrder.walletHoldId)
      : null;

  /*
   * One wallet transaction document per PayPal capture, so a retried capture
   * cannot write its deduction twice.
   */
  const walletTransactionRef = adminDb
    .collection("walletTransactions")
    .doc(`paypal_${captureId}`);

  /*
   * Deterministic from the capture, so a retried settlement (or a sweep and a
   * webhook racing over the same order) queues one receipt rather than one per
   * attempt.
   */
  const outboxRef = adminDb
    .collection(NOTIFICATION_OUTBOX_COLLECTION)
    .doc(paymentReceivedOutboxId(captureId));

  let queuedNotification: DocumentReference | undefined;
  let refusal: PaymentFailure | null = null;

  await adminDb.runTransaction(async (transaction) => {
    // Every read comes before the first write: Firestore rejects the reverse
    // order, and a retried capture must see the current status of all four
    // documents rather than the copy read before the capture call.
    const walletSnapshot = await transaction.get(walletRef);
    const paymentOrderSnapshot = await transaction.get(paymentOrderRef);
    const requestSnapshot = await transaction.get(requestRef);
    const holdSnapshot = holdRef ? await transaction.get(holdRef) : null;
    /*
     * Read only when a wallet share is being taken: the ledger document is what
     * makes an older half-settlement visible, and a PayPal-only payment writes
     * none for it to find.
     */
    const ledgerSnapshot =
      walletApplied > 0 ? await transaction.get(walletTransactionRef) : null;

    const currentPaymentOrder = paymentOrderSnapshot.data();

    if (!currentPaymentOrder) {
      throw new Error("PayPal payment order could not be found.");
    }

    if (currentPaymentOrder.status === "completed") {
      return;
    }

    if (currentPaymentOrder.userId !== paymentOrder.userId) {
      throw new Error("Payment ownership verification failed.");
    }

    if (!requestSnapshot.exists) {
      /*
       * The document this payment is for is gone. It is a refusal, not an
       * exception: a retry cannot recreate the request, so an asynchronous
       * caller acknowledges instead of redelivering, and a synchronous one
       * answers 404. Throwing here made the webhook read the request a second
       * time only to decide the same thing before it called this.
       */
      refusal = {
        ok: false,
        status: 404,
        error: "Request for this payment could not be found.",
        code: "REQUEST_NOT_FOUND",
      };
      return;
    }

    const requestData = requestSnapshot.data() ?? {};

    /*
     * The request was already settled — by the browser capture, or by an earlier
     * delivery of this same event. Move no money a second time, but finish the
     * payment-order mark so this capture is not left "capturing" for the
     * reconciliation report to chase forever. Whoever settled it queued the
     * receipt, so this call has none to deliver.
     */
    if (
      requestData.status === "paid" ||
      requestData.payment?.status === "completed"
    ) {
      transaction.update(paymentOrderRef, {
        status: "completed",
        captureId,
        capturedAmount,
        capturedCurrency,
        completedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    const statusError = mainPaymentStatusError(requestData.status);
    if (statusError) {
      refusal = {
        ok: false,
        status: 409,
        error: statusError,
        code: "REQUEST_NOT_PAYABLE",
      };
      return;
    }

    /*
     * Read the balance through the compat helper (ADR-0008, phase 2): a wallet
     * may hold the decimal field or the integer one, and the debit is
     * arithmetic that must not run in floats.
     */
    const currentBalanceMinor = walletSnapshot.exists
      ? storedMinor(walletSnapshot.data(), "balance")
      : 0;
    const walletAppliedMinor = minorFromStored(walletApplied);

    if (!isMinor(currentBalanceMinor) || currentBalanceMinor < 0) {
      throw new Error("The wallet balance is invalid.");
    }

    if (!isMinor(walletAppliedMinor) || walletAppliedMinor < 0) {
      throw new Error("The stored wallet amount is invalid.");
    }

    /*
     * A ledger document for this capture on an order that was never completed is
     * the trace of an older, non-atomic attempt: the money already left the
     * wallet. Debiting it again would charge the customer twice, so skip the
     * debit and still mark the request and the order below.
     */
    const walletAlreadyDebited = ledgerSnapshot?.exists === true;

    if (walletApplied > 0 && !walletAlreadyDebited) {
      if (walletAppliedMinor > currentBalanceMinor) {
        throw new Error(
          "Insufficient wallet balance to complete this payment."
        );
      }

      const newBalanceMinor = subtractMinor(
        currentBalanceMinor,
        walletAppliedMinor
      );

      // Consume the reservation in the same write that debits the balance.
      transaction.set(
        walletRef,
        {
          ...balanceFields(newBalanceMinor),
          ...reservedFields(
            reservedAfterReleaseMinor(walletSnapshot, holdSnapshot)
          ),
          currency: walletSnapshot.exists
            ? walletSnapshot.data()?.currency || "USD"
            : "USD",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      deleteConsumedWalletHold(transaction, holdRef, holdSnapshot);

      transaction.set(walletTransactionRef, {
        userId: paymentOrder.userId,
        type: "payment",
        ...ledgerFields(-walletAppliedMinor, newBalanceMinor),
        requestId,
        description: "Request Payment",
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    /*
     * Same transaction as the money: if this commits, the receipt is owed and
     * the cron will keep trying; if it aborts, nothing claims a payment was
     * settled.
     */
    enqueueNotification(
      transaction,
      outboxRef,
      buildPaymentReceivedNotification({
        userId: String(paymentOrder.userId),
        requestId,
        customerName:
          (requestData.customerName as string | undefined) ||
          requestData.shippingAddress?.firstName ||
          "Customer",
      })
    );

    queuedNotification = outboxRef;

    const payment = {
      provider: paymentMethod,
      paymentMethod,
      orderId: orderID,
      captureId,
      amount: totalRequired,
      amountPaid: totalRequired,
      paypalAmount: capturedAmount,
      walletAmount: walletApplied,
      quoteAmount: baseAmount,
      currency: capturedCurrency,
      status: "completed",
      paidAt: FieldValue.serverTimestamp(),
    };

    transaction.update(requestRef, {
      status: "paid",
      payment,
      updatedAt: FieldValue.serverTimestamp(),
    });

    /*
     * The paid counters move with the money, in this same transaction. The write
     * cannot abort the settlement: `applyRequestCounterDelta` reports drift
     * instead of throwing, so a broken counter path degrades the dashboard rather
     * than failing money PayPal has already captured.
     */
    applyRequestCounterDelta(
      transaction,
      requestCounterDelta(requestData, {
        ...requestData,
        status: "paid",
        payment,
      })
    );

    transaction.update(paymentOrderRef, {
      status: "completed",
      captureId,
      capturedAmount,
      capturedCurrency,
      completedAt: FieldValue.serverTimestamp(),
    });
  });

  if (refusal) return refusal;

  return {
    ok: true,
    paymentMethod,
    walletApplied,
    totalRequired,
    baseAmount,
    ...(queuedNotification
      ? { notificationOutboxRef: queuedNotification }
      : {}),
  };
}
