/**
 * Refund arithmetic, and the one write that returns money to a wallet.
 *
 * A refund is split across the sources that paid it: the wallet share is
 * credited immediately, inside a Firestore transaction, with a ledger entry;
 * the PayPal share is recorded by an admin once PayPal confirms it. Four routes
 * take part in that flow — the customer accepting an offer, the admin
 * completing it, the customer asking for a full refund, the admin finalising
 * one — and each used to carry its own copy of the split and its own wallet
 * credit. Copies drift: a rounding fix in one is a double refund in another.
 *
 * The split arithmetic here is pure so it can be tested without Firestore; the
 * credit is the only part that writes, and it takes the caller's transaction so
 * the wallet balance, the ledger entry and the request state still commit
 * together.
 */

import {
  FieldValue,
  type DocumentReference,
  type Transaction,
} from "firebase-admin/firestore";

import { minorFromStored, storedMinor } from "@/lib/money";
import { balanceFields, ledgerFields } from "@/lib/moneyMode";

/** Two decimal places — the unit every stored refund amount is written in. */
export function roundMoney(value: number): number {
  return Number(value.toFixed(2));
}

/** What is still refundable from each source that paid. */
export interface RefundSources {
  wallet: number;
  paypal: number;
}

/**
 * What remains in each source after the partial refunds already recorded.
 *
 * The remainder has to be derived from the refunds, not from the original
 * payment: a full refund that returned `payment.walletAmount` again after a
 * partial refund has already spent part of that share would pay the customer
 * twice for it.
 *
 * Amounts are validated by the caller (a `NaN` here would silently poison both
 * portions), and legacy entries are read in their recorded shape: an explicit
 * wallet/paypal split when one exists, `method: "wallet"` before splits were
 * recorded, and otherwise "wallet first", which is how a refund is allocated.
 */
export function remainingRefundable(
  paid: RefundSources,
  partialRefunds: unknown
): RefundSources {
  let wallet = roundMoney(paid.wallet);
  let paypal = roundMoney(paid.paypal);

  const refunds = Array.isArray(partialRefunds)
    ? (partialRefunds as Array<Record<string, unknown>>)
    : [];

  for (const refund of refunds) {
    const refunded = roundMoney(Number(refund?.amount ?? 0));

    if (!Number.isFinite(refunded) || refunded <= 0) continue;

    const walletField = Number(refund?.walletRefundAmount);
    const paypalField = Number(refund?.paypalRefundAmount);
    const hasRecordedSplit =
      Number.isFinite(walletField) || Number.isFinite(paypalField);

    let walletShare: number;
    let paypalShare: number;

    if (hasRecordedSplit) {
      walletShare = Number.isFinite(walletField) ? Math.max(0, walletField) : 0;

      paypalShare = Number.isFinite(paypalField)
        ? Math.max(0, paypalField)
        : Math.max(0, refunded - walletShare);
    } else if (refund?.method === "wallet") {
      walletShare = refunded;
      paypalShare = 0;
    } else {
      /*
       * Older entries recorded only an amount. Consume the wallet share first,
       * exactly how a refund is split, so the remaining wallet is not
       * overstated and refunded a second time.
       */
      walletShare = Math.min(refunded, wallet);
      paypalShare = roundMoney(refunded - walletShare);
    }

    wallet = roundMoney(Math.max(0, wallet - walletShare));
    paypal = roundMoney(Math.max(0, paypal - paypalShare));
  }

  return { wallet, paypal };
}

/**
 * Split a refund amount over the sources.
 *
 * `wallet` means the whole amount goes to the wallet. Any other preference
 * returns money to where it came from, so the remaining wallet share is used
 * first and the rest is owed through PayPal. The caller checks that PayPal can
 * cover its part; the tolerance and the message belong to the route.
 */
export function splitRefundSources(
  amount: number,
  preference: string,
  remaining: RefundSources
): { walletAmount: number; paypalAmount: number } {
  const walletAmount =
    preference === "wallet" ? amount : Math.min(amount, remaining.wallet);

  const paypalAmount =
    preference === "wallet" ? 0 : roundMoney(amount - walletAmount);

  return { walletAmount, paypalAmount };
}

/**
 * The `partialRefunds` array and running total after one more completed refund.
 *
 * Every refund records itself in both, so the next full-refund calculation sees
 * what has already been returned. The total is rounded once, on the sum, rather
 * than trusting the stored value to be exact.
 */
export function appendPartialRefund(
  existing: unknown,
  record: Record<string, unknown>,
  previousTotal: unknown
): { partialRefunds: unknown[]; totalRefundedAmount: number } {
  const refunds = Array.isArray(existing) ? existing : [];
  const alreadyRefunded = roundMoney(Number(previousTotal ?? 0));

  return {
    partialRefunds: [...refunds, record],
    totalRefundedAmount: roundMoney(
      alreadyRefunded + roundMoney(Number(record.amount ?? 0))
    ),
  };
}

export interface WalletRefundCredit {
  transaction: Transaction;
  walletRef: DocumentReference;
  /** The ledger document for this refund; its id goes on the refund record. */
  walletTransactionRef: DocumentReference;
  userId: string;
  requestId: string;
  amount: number;
  description: string;
  createdBy: string;
  /** Optional so a customer-initiated refund does not record an admin email. */
  createdByEmail?: string | null;
}

/**
 * Credit the wallet share and write its ledger entry in the caller's
 * transaction.
 *
 * Reads the wallet, so it must be called after the caller's last read: Firestore
 * rejects a transaction that reads after it has written. Amounts are added in
 * minor units (ADR-0008), so a refund cannot leave a float tail in a balance
 * that later arithmetic reads back.
 */
export async function creditWalletRefund(
  input: WalletRefundCredit
): Promise<void> {
  const { transaction, walletRef, amount } = input;

  const walletSnapshot = await transaction.get(walletRef);

  const currentBalanceMinor = walletSnapshot.exists
    ? storedMinor(walletSnapshot.data(), "balance")
    : 0;

  const newBalanceMinor = currentBalanceMinor + minorFromStored(amount);

  transaction.set(
    walletRef,
    {
      ...balanceFields(newBalanceMinor),
      currency: walletSnapshot.exists
        ? walletSnapshot.data()?.currency || "USD"
        : "USD",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  transaction.set(input.walletTransactionRef, {
    userId: input.userId,
    type: "refund",
    ...ledgerFields(minorFromStored(amount), newBalanceMinor),
    description: input.description,
    requestId: input.requestId,
    createdAt: FieldValue.serverTimestamp(),
    createdBy: input.createdBy,
    /*
     * Present-but-null means "an admin without an email", which the admin
     * routes record explicitly; absent means a customer refund, which records
     * no admin at all.
     */
    ...(input.createdByEmail !== undefined
      ? { createdByEmail: input.createdByEmail }
      : {}),
  });
}
