import { NextRequest, NextResponse } from "next/server";

import crypto from "crypto";

import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";

import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { withErrorHandler } from "@/utils/errors";
import { recordAdminAudit } from "@/lib/adminAudit";
import { adminCreditBodySchema, readAndValidateBody } from "@/lib/validation";
import {
  readIdempotencyKey,
  readIdempotentResponse,
  rememberIdempotentResponse,
} from "@/lib/idempotency";
import { creditWallet } from "@/lib/wallet/creditWallet";
import { minorFromStored } from "@/lib/money";
import {
  remainingRefundable,
  roundMoney,
  splitRefundSources,
} from "@/lib/paypal/refundSettlement";
import { walletCreditMax } from "@/config/walletCreditLimit";

interface CreditResponse {
  success: true;
  customerId: string;
  previousBalance: number;
  creditAdded: number;
  newBalance: number;
  transactionId: string;
  type: "admin_credit";
  /** Set when the customer has a refund still pending. */
  warning?: string;
}

export const POST = withErrorHandler(async (request: NextRequest) => {
  try {
    /*
     * ========================================
     * ADMIN AUTHORIZATION
     * ========================================
     */

    const admin = await requireAdmin(request);

    /*
     * ========================================
     * READ REQUEST
     * ========================================
     */

    const parsed = await readAndValidateBody(request, adminCreditBodySchema);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error },
        { status: 400 }
      );
    }

    const { customerId, amount, description, force } = parsed.data;

    const idempotencyKey = readIdempotencyKey(request);
    const replayScope = {
      uid: admin.uid,
      scope: "admin.wallet.credit",
      key: idempotencyKey ?? "",
    };

    if (idempotencyKey) {
      const prior = await readIdempotentResponse(replayScope);
      if (prior) return NextResponse.json(prior.body, { status: prior.status });
    }

    /*
     * A refund is settled by `/api/admin/requests/[id]/refund/settle`, never by
     * this route: that endpoint credits the wallet share and records the PayPal
     * share in one transaction. This route issues credits an admin chooses, so a
     * credit landing while the customer has a refund pending may be unlinked to
     * it, and completing that refund later would credit the wallet a second time.
     *
     * A goodwill credit while a refund is pending is legitimate, so this does
     * not refuse outright - but a passive warning is not a decision: it lives
     * in a transient toast and leaves no trace that the admin ever saw it. The
     * admin must send `force: true` to issue the credit anyway, and the audit
     * row records that acknowledgement.
     *
     * A credit that *covers* an open refund's wallet share is that share: below,
     * the request is marked as returned in the same transaction as the money, so
     * the refund cannot pay the same amount twice. A smaller credit stays
     * unlinked - it is a goodwill amount, and the refund still owes what it
     * fixed.
     */
    const pendingRefund = await adminDb
      .collection("requests")
      .where("userId", "==", customerId)
      .where("refundRequest.status", "==", "requested")
      // firestore-list: internal - a customer has a refund open at most a few at
      // a time; the cap is what keeps this advisory from paging.
      .limit(5)
      .get();

    const pendingRefundDocs = pendingRefund.docs ?? [];

    /*
     * A partial refund awaiting payment is the same hazard through a different
     * field. The offer route writes `partialRefundOffer`, not `refundRequest`,
     * so the query above could not see it: an admin could credit the wallet with
     * no warning and no trace, and `/partial-refund/complete` would then pay the
     * wallet portion again. Equality filters only, which Firestore serves by
     * merging single-field indexes - an `in` here would need a composite index
     * and silently start failing if that index were ever dropped.
     */
    const pendingPartialRefund = await adminDb
      .collection("requests")
      .where("userId", "==", customerId)
      .where("partialRefundOffer.status", "==", "accepted")
      // firestore-list: internal - same bound as the advisory above.
      .limit(5)
      .get();

    const pendingPartialRefundDocs = pendingPartialRefund.docs ?? [];

    /*
     * ========================================
     * VALIDATE CUSTOMER
     * ========================================
     *
     * `adminCreditBodySchema` already rejects an empty or whitespace id and a
     * non-positive or over-precise amount, so there is no second check here:
     * it would be unreachable, and unreachable money handling reads as
     * protection that does not exist.
     */

    const creditAmount = Number(amount.toFixed(2));

    /*
     * The open refund this credit pays the wallet half of, if any: the first one
     * whose wallet share the credit covers in full. Minor units, because two
     * decimal amounts compared as floats is how a 50.00 credit fails to cover a
     * 50.00 share.
     */
    const creditMinor = minorFromStored(creditAmount);
    const linkedRefund =
      pendingRefundDocs.find((doc) => {
        const walletPortion = Number(
          doc.get("refundRequest.walletAmount") ?? 0
        );

        return (
          walletPortion > 0 &&
          minorFromStored(Number(walletPortion.toFixed(2))) <= creditMinor
        );
      }) ?? null;

    /*
     * What the partial refund would pay into the wallet, so the warning names a
     * number instead of a hazard. Read-only arithmetic on the same documents -
     * completion recomputes it from the same function, so the figure an admin is
     * warned about is the figure that would be paid.
     */
    const duplicateWalletAmount = pendingPartialRefundDocs.reduce(
      (total, doc) => {
        const remaining = remainingRefundable(
          {
            wallet: Math.max(0, Number(doc.get("payment.walletAmount") ?? 0)),
            paypal: Math.max(0, Number(doc.get("payment.paypalAmount") ?? 0)),
          },
          doc.get("partialRefunds")
        );

        const { walletAmount } = splitRefundSources(
          Number(doc.get("partialRefundOffer.amount") ?? 0),
          "original_payment",
          remaining
        );

        return total + walletAmount;
      },
      0
    );

    const pendingRefundWarning =
      pendingPartialRefundDocs.length > 0
        ? "This customer has a partial refund awaiting payment. This credit is " +
          "not part of it - completing that refund will credit the wallet a " +
          `further ${roundMoney(duplicateWalletAmount).toFixed(2)}.`
        : pendingRefundDocs.length === 0
          ? undefined
          : linkedRefund
            ? "This customer has a pending refund request. This credit covers " +
              "that refund's wallet share, so it is recorded as returned - " +
              "completing the refund will not credit the wallet again."
            : "This customer has a pending refund request. This credit is not " +
              "linked to it - completing the refund later will credit the " +
              "wallet again.";

    if (pendingRefundWarning && !force) {
      return NextResponse.json(
        {
          success: false,
          error: `${pendingRefundWarning} Re-send with "force": true to issue the credit anyway.`,
          code: "PENDING_REFUND_ACK_REQUIRED",
        },
        { status: 409 }
      );
    }

    /*
     * The rail is configurable (`WALLET_CREDIT_MAX`) but never absent: see
     * `src/config/walletCreditLimit.ts`. The message names the limit that actually
     * applied, so an operator who raised it does not read a stale 10,000.
     */
    const creditMax = walletCreditMax();

    if (creditAmount > creditMax) {
      return NextResponse.json(
        {
          success: false,
          error: `A maximum of ${creditMax.toLocaleString("en-US")} credits can be added at once.`,
          code: "CREDIT_LIMIT_EXCEEDED",
          limit: creditMax,
        },
        {
          status: 400,
        }
      );
    }

    /*
     * ========================================
     * REFERENCES
     * ========================================
     */

    const customerRef = adminDb.collection("users").doc(customerId);

    const walletRef = adminDb.collection("wallets").doc(customerId);

    /*
     * With an idempotency key the ledger id is derived from admin + key, so
     * two concurrent identical submissions write the same document. Firestore
     * serialises them: the loser retries, sees the first ledger row inside
     * its transaction and replays that response instead of crediting again.
     * The Redis check above cannot provide that exclusivity on its own.
     */
    const transactionRef = idempotencyKey
      ? adminDb
          .collection("walletTransactions")
          .doc(
            crypto
              .createHash("sha256")
              .update(`${admin.uid}:${idempotencyKey}`, "utf8")
              .digest("hex")
          )
      : adminDb.collection("walletTransactions").doc();

    /*
     * ========================================
     * ATOMIC WALLET CREDIT
     * ========================================
     */

    const result = await adminDb.runTransaction(async (transaction) => {
      /*
       * Firestore transactions require
       * all reads before writes.
       */

      const customerSnapshot = await transaction.get(customerRef);

      /*
       * The real idempotency guard. It has to run inside the transaction,
       * because the Redis replay read before it is not atomic and two
       * simultaneous submissions both miss it.
       */
      if (idempotencyKey) {
        const priorLedger = await transaction.get(transactionRef);

        if (priorLedger.exists) {
          const replay = priorLedger.data()?.replayResponse as
            CreditResponse | undefined;

          if (replay) {
            return { replayed: true as const, response: replay };
          }
        }
      }

      /*
       * CUSTOMER
       */

      if (!customerSnapshot.exists) {
        throw new Error("CUSTOMER_NOT_FOUND");
      }

      const customerData = customerSnapshot.data();

      /*
       * Never credit admin accounts.
       */

      if (customerData?.role === "admin") {
        throw new Error("CANNOT_CREDIT_ADMIN");
      }

      /*
       * ====================================
       * CREDIT THE WALLET
       * ====================================
       *
       * The balance and its ledger entry are written by the shared credit, the
       * same one the refund settlement uses: adding money to a wallet is one
       * operation, whichever workflow asked for it. The replay copy an
       * idempotent request stores names the new balance, so it is built from the
       * credit's result rather than predicted before it.
       */

      const buildResponse = (balances: {
        previousBalance: number;
        balance: number;
      }): CreditResponse => ({
        success: true,
        customerId,
        previousBalance: balances.previousBalance,
        creditAdded: creditAmount,
        newBalance: balances.balance,
        transactionId: transactionRef.id,
        type: "admin_credit",
        ...(pendingRefundWarning ? { warning: pendingRefundWarning } : {}),
      });

      let replayResponse: CreditResponse | undefined;

      const change = await creditWallet({
        transaction,
        walletRef,
        ledgerRef: transactionRef,
        userId: customerId,
        amount: creditAmount,
        type: "admin_credit",
        description,
        // Names the refund when this credit is its wallet half, so the ledger
        // shows why the money moved instead of reading as an unrelated gift.
        requestId: linkedRefund?.id ?? null,
        createdBy: admin.uid,
        ...(idempotencyKey
          ? {
              ledgerExtras: (credited) => {
                replayResponse = buildResponse(credited);

                return { replayResponse };
              },
            }
          : {}),
      });

      const response: CreditResponse = replayResponse ?? buildResponse(change);

      /*
       * Marks the refund's wallet share as returned, in the same transaction as
       * the money. Without this the refund credits the same share again and the
       * customer is paid twice - legitimate ledger rows, balanced balance, and
       * no job that can tell.
       *
       * `update`, not `set` with merge: a dotted key passed to `set` is stored as
       * a literal field name (only `update` reads it as a path), which is the
       * shape bug the analytics counters had.
       */
      if (linkedRefund) {
        transaction.update(linkedRefund.ref, {
          "refundRequest.walletStatus": "completed",
          "refundRequest.walletTransactionId": transactionRef.id,
          "refundRequest.walletCreditSource": "admin_credit",
          "refundRequest.walletCompletedAt": FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      return { replayed: false as const, response };
    });

    /*
     * A concurrent duplicate that lost the ledger race has already been
     * answered from the winner's record; it must not write an audit row or
     * touch the idempotency store again.
     */
    if (result.replayed) {
      return NextResponse.json(result.response);
    }

    /*
     * ========================================
     * SUCCESS
     * ========================================
     */

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email,
      action: "wallet.credit",
      targetType: "user",
      targetId: customerId,
      detail: {
        type: "admin_credit",
        amount: creditAmount,
        // Durable trace of the acknowledgement a transient toast could never
        // provide: the ledger shows the admin knew the credit was unlinked
        // from a pending refund when it was issued - or, when `linkedRefundId`
        // is present, which refund's wallet share this credit settled.
        ...(pendingRefundWarning ? { pendingRefundAcknowledged: true } : {}),
        ...(pendingPartialRefundDocs.length > 0
          ? {
              pendingPartialRefundAcknowledged: true,
              partialRefundIds: pendingPartialRefundDocs.map((doc) => doc.id),
              // The amount completing that refund would add to the wallet, so a
              // doubled balance is recognisable from the audit row alone.
              duplicateWalletAmount: roundMoney(duplicateWalletAmount),
            }
          : {}),
        ...(linkedRefund
          ? {
              refundWalletPortionCredited: true,
              linkedRefundId: linkedRefund.id,
            }
          : {}),
      },
    });

    const responseBody = result.response;

    if (idempotencyKey) {
      await rememberIdempotentResponse(replayScope, {
        status: 200,
        body: responseBody,
      });
    }

    return NextResponse.json(responseBody);
  } catch (error) {
    /*
     * ========================================
     * AUTH ERRORS
     * ========================================
     */

    const authError = getAdminAuthError(error);

    if (
      authError.status !== 500 ||
      (error instanceof Error &&
        [
          "AUTHENTICATION_REQUIRED",
          "INVALID_AUTHENTICATION",
          "USER_PROFILE_NOT_FOUND",
          "ADMIN_ACCESS_REQUIRED",
        ].includes(error.message))
    ) {
      return NextResponse.json(
        {
          success: false,
          error: authError.error,
        },
        {
          status: authError.status,
        }
      );
    }

    /*
     * ========================================
     * CUSTOM ERRORS
     * ========================================
     */

    if (error instanceof Error) {
      if (error.message === "CUSTOMER_NOT_FOUND") {
        return NextResponse.json(
          {
            success: false,
            error: "Customer could not be found.",
          },
          {
            status: 404,
          }
        );
      }

      if (error.message === "CANNOT_CREDIT_ADMIN") {
        return NextResponse.json(
          {
            success: false,
            error:
              "Admin accounts cannot be credited through customer wallet management.",
          },
          {
            status: 400,
          }
        );
      }

      if (error.message === "INVALID_WALLET_BALANCE") {
        return NextResponse.json(
          {
            success: false,
            error: "The customer's wallet balance is invalid.",
          },
          {
            status: 500,
          }
        );
      }
    }

    /*
     * ========================================
     * UNKNOWN ERROR
     * ========================================
     */

    console.error("Admin wallet credit error:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Unable to add wallet credits.",
      },
      {
        status: 500,
      }
    );
  }
});
