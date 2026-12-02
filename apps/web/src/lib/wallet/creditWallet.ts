/**
 * The one write that adds money to a wallet.
 *
 * A wallet credit is a balance update and a ledger entry that must agree, so
 * they are written together in the caller's transaction: if one lands without
 * the other, the balance and the history disagree and the reconciliation sweep
 * reports drift forever. The amount is added in minor units (ADR-0008), so a
 * credit can never leave a float tail in a balance that later arithmetic reads
 * back.
 *
 * Both the admin credit route and every refund route go through here. They
 * differ in the ledger's `type` and in fields only they record (the replay copy
 * an idempotent request stores), not in how money is added.
 *
 * The ledger row is readable by the customer it belongs to (firestore.rules),
 * so it names the actor by opaque uid only. The actor's email is written to
 * `adminAuditLog`, which no customer can read.
 */

import {
  FieldValue,
  type DocumentReference,
  type Transaction,
} from "firebase-admin/firestore";

import { isMinor, minorFromStored, storedMinor, toDecimal } from "@/lib/money";
import { balanceFields, ledgerFields } from "@/lib/moneyMode";

/** The balance before and after the credit, in both units the code uses. */
export interface WalletCreditChange {
  previousBalanceMinor: number;
  balanceMinor: number;
  previousBalance: number;
  balance: number;
}

export interface WalletCreditInput {
  transaction: Transaction;
  walletRef: DocumentReference;
  /** The ledger document for this credit; callers that key it themselves pass that ref. */
  ledgerRef: DocumentReference;
  userId: string;
  /** Already rounded to cents by the caller. */
  amount: number;
  type: "refund" | "admin_credit";
  description: string;
  requestId: string | null;
  /** The acting account's uid; the email lives in `adminAuditLog` instead. */
  createdBy: string;
  /**
   * Extra ledger fields that depend on the resulting balance — the idempotent
   * credit route stores the response it will replay, which names the new
   * balance.
   */
  ledgerExtras?: (change: WalletCreditChange) => Record<string, unknown>;
}

/**
 * Credit the wallet and write its ledger entry.
 *
 * Reads the wallet, so it must be called after the caller's last read:
 * Firestore rejects a transaction that reads after it has written.
 */
export async function creditWallet(
  input: WalletCreditInput
): Promise<WalletCreditChange> {
  const { transaction, walletRef, amount } = input;

  const walletSnapshot = await transaction.get(walletRef);

  const previousBalanceMinor = walletSnapshot.exists
    ? storedMinor(walletSnapshot.data(), "balance")
    : 0;

  // A corrupt balance must stop the credit rather than be added to: NaN would
  // be written back as the balance and read as zero by every later check.
  if (!isMinor(previousBalanceMinor) || previousBalanceMinor < 0) {
    throw new Error("INVALID_WALLET_BALANCE");
  }

  const amountMinor = minorFromStored(amount);
  const balanceMinor = previousBalanceMinor + amountMinor;

  const change: WalletCreditChange = {
    previousBalanceMinor,
    balanceMinor,
    previousBalance: toDecimal(previousBalanceMinor),
    balance: toDecimal(balanceMinor),
  };

  transaction.set(
    walletRef,
    {
      ...balanceFields(balanceMinor),
      currency: walletSnapshot.exists
        ? walletSnapshot.data()?.currency || "USD"
        : "USD",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  transaction.set(input.ledgerRef, {
    userId: input.userId,
    type: input.type,
    ...ledgerFields(amountMinor, balanceMinor),
    description: input.description,
    requestId: input.requestId,
    createdAt: FieldValue.serverTimestamp(),
    createdBy: input.createdBy,
    ...(input.ledgerExtras ? input.ledgerExtras(change) : {}),
  });

  return change;
}
