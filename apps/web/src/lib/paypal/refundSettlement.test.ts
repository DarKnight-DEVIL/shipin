/**
 * Refund arithmetic and the wallet credit.
 *
 * These rules decide how much of a refund each source still owes. A mistake
 * here pays a customer twice for the same money, so the cases pin the legacy
 * shapes that exist in stored data — a recorded split, `method: "wallet"` from
 * before splits were recorded, and an amount on its own.
 */

import { describe, it, expect, vi } from "vitest";

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "__SERVER_TS__" },
}));

import {
  appendPartialRefund,
  creditWalletRefund,
  remainingRefundable,
  roundMoney,
  splitRefundSources,
} from "./refundSettlement";

describe("remainingRefundable", () => {
  it("returns the whole payment when nothing has been refunded", () => {
    expect(
      remainingRefundable({ wallet: 20, paypal: 84.7 }, [])
    ).toEqual({ wallet: 20, paypal: 84.7 });
  });

  it("consumes a recorded split", () => {
    expect(
      remainingRefundable({ wallet: 20, paypal: 84.7 }, [
        { amount: 10, walletRefundAmount: 10, paypalRefundAmount: 0 },
      ])
    ).toEqual({ wallet: 10, paypal: 84.7 });
  });

  it("reads a legacy wallet refund with no split recorded", () => {
    expect(
      remainingRefundable({ wallet: 20, paypal: 84.7 }, [
        { amount: 5, method: "wallet" },
      ])
    ).toEqual({ wallet: 15, paypal: 84.7 });
  });

  it("consumes the wallet share first for an amount-only entry", () => {
    // Otherwise the remaining wallet is overstated and refunded a second time.
    expect(
      remainingRefundable({ wallet: 20, paypal: 84.7 }, [{ amount: 30 }])
    ).toEqual({ wallet: 0, paypal: 74.7 });
  });

  it("ignores malformed entries and never goes negative", () => {
    expect(
      remainingRefundable({ wallet: 10, paypal: 10 }, [
        { amount: "nonsense" },
        { amount: 0 },
        { amount: 25 },
      ])
    ).toEqual({ wallet: 0, paypal: 0 });
  });

  it("treats a missing refund list as empty", () => {
    expect(remainingRefundable({ wallet: 10, paypal: 10 }, undefined)).toEqual({
      wallet: 10,
      paypal: 10,
    });
  });
});

describe("splitRefundSources", () => {
  const remaining = { wallet: 20, paypal: 84.7 };

  it("sends the whole amount to the wallet when that is the preference", () => {
    expect(splitRefundSources(30, "wallet", remaining)).toEqual({
      walletAmount: 30,
      paypalAmount: 0,
    });
  });

  it("uses the remaining wallet first for the original payment method", () => {
    expect(splitRefundSources(30, "original_payment", remaining)).toEqual({
      walletAmount: 20,
      paypalAmount: 10,
    });
  });

  it("leaves an all-PayPal refund alone when no wallet remains", () => {
    expect(
      splitRefundSources(10, "original_payment", { wallet: 0, paypal: 50 })
    ).toEqual({ walletAmount: 0, paypalAmount: 10 });
  });
});

describe("appendPartialRefund", () => {
  it("appends the record and accumulates the rounded total", () => {
    expect(
      appendPartialRefund([{ amount: 10 }], { amount: 5.55 }, 10)
    ).toEqual({
      partialRefunds: [{ amount: 10 }, { amount: 5.55 }],
      totalRefundedAmount: 15.55,
    });
  });

  it("starts from an empty list when the field is missing", () => {
    expect(appendPartialRefund(undefined, { amount: 2 }, undefined)).toEqual({
      partialRefunds: [{ amount: 2 }],
      totalRefundedAmount: 2,
    });
  });
});

function fakeTransaction(
  snapshot: { exists: boolean; data: () => Record<string, unknown> | undefined }
) {
  const writes: Array<{ ref: unknown; data: Record<string, unknown> }> = [];

  const transaction = {
    get: async () => snapshot,
    set: (ref: unknown, data: Record<string, unknown>) => {
      writes.push({ ref, data });
    },
  };

  return { transaction: transaction as never, writes };
}

describe("creditWalletRefund", () => {
  const walletRef = { id: "wallets/user-1" };
  const ledgerRef = { id: "walletTransactions/refund-1" };

  it("credits in minor units and writes the ledger entry", async () => {
    const { transaction, writes } = fakeTransaction({
      exists: true,
      data: () => ({ balance: 50, currency: "INR" }),
    });

    await creditWalletRefund({
      transaction,
      walletRef: walletRef as never,
      walletTransactionRef: ledgerRef as never,
      userId: "user-1",
      requestId: "req-1",
      amount: 20,
      description: "Partial refund",
      createdBy: "admin-1",
      createdByEmail: "admin@shipin.test",
    });

    expect(writes[0].data).toEqual({
      balance: 70,
      balanceMinor: 7000,
      currency: "INR",
      updatedAt: "__SERVER_TS__",
    });
    expect(writes[1].data).toMatchObject({
      userId: "user-1",
      type: "refund",
      amount: 20,
      amountMinor: 2000,
      balanceAfter: 70,
      balanceAfterMinor: 7000,
      requestId: "req-1",
      description: "Partial refund",
      createdBy: "admin-1",
      createdByEmail: "admin@shipin.test",
    });
  });

  it("cleans a float sum up to cents before it is stored", () => {
    // 0.1 + 0.2 is 0.30000000000000004; a refund total like that is written
    // back as-is and breaks the next comparison.
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
  });

  it("does not record an admin email for a customer refund", async () => {
    const { transaction, writes } = fakeTransaction({
      exists: true,
      data: () => ({ balance: 0 }),
    });

    await creditWalletRefund({
      transaction,
      walletRef: walletRef as never,
      walletTransactionRef: ledgerRef as never,
      userId: "user-1",
      requestId: "req-1",
      amount: 5,
      description: "Partial refund",
      createdBy: "user-1",
    });

    expect(writes[1].data).not.toHaveProperty("createdByEmail");
  });

  it("defaults a missing wallet to a zero USD balance", async () => {
    const { transaction, writes } = fakeTransaction({
      exists: false,
      data: () => undefined,
    });

    await creditWalletRefund({
      transaction,
      walletRef: walletRef as never,
      walletTransactionRef: ledgerRef as never,
      userId: "user-1",
      requestId: "req-1",
      amount: 12.5,
      description: "Partial refund",
      createdBy: "user-1",
    });

    expect(writes[0].data).toMatchObject({
      balance: 12.5,
      balanceMinor: 1250,
      currency: "USD",
    });
  });
});
