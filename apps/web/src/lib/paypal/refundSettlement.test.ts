/**
 * Refund arithmetic.
 *
 * These rules decide how much of a refund each source still owes, and when a
 * refund is finished. A mistake here pays a customer twice for the same money,
 * so the cases pin the legacy shapes that exist in stored data — a recorded
 * split, `method: "wallet"` from before splits were recorded, and an amount on
 * its own.
 */

import { describe, it, expect, vi } from "vitest";

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "__SERVER_TS__" },
}));

import {
  appendPartialRefund,
  refundCompletionFields,
  refundPortions,
  remainingRefundable,
  roundMoney,
  splitRefundSources,
} from "./refundSettlement";

describe("remainingRefundable", () => {
  it("returns the whole payment when nothing has been refunded", () => {
    expect(remainingRefundable({ wallet: 20, paypal: 84.7 }, [])).toEqual({
      wallet: 20,
      paypal: 84.7,
    });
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
    expect(appendPartialRefund([{ amount: 10 }], { amount: 5.55 }, 10)).toEqual(
      {
        partialRefunds: [{ amount: 10 }, { amount: 5.55 }],
        totalRefundedAmount: 15.55,
      }
    );
  });

  it("starts from an empty list when the field is missing", () => {
    expect(appendPartialRefund(undefined, { amount: 2 }, undefined)).toEqual({
      partialRefunds: [{ amount: 2 }],
      totalRefundedAmount: 2,
    });
  });
});

describe("refundPortions", () => {
  it("is done when both portions are recorded", () => {
    expect(
      refundPortions({
        walletAmount: 20,
        paypalAmount: 80,
        walletStatus: "completed",
        paypalRefundStatus: "completed",
      })
    ).toMatchObject({ walletDone: true, paypalDone: true, settled: true });
  });

  it("is not done while PayPal is still outstanding", () => {
    // This is the state the wallet route leaves behind, and the reason the
    // PayPal route has to finish the request rather than the wallet one.
    expect(
      refundPortions({
        walletAmount: 20,
        paypalAmount: 80,
        walletStatus: "completed",
      })
    ).toMatchObject({ walletDone: true, paypalDone: false, settled: false });
  });

  it("needs nothing for a portion of zero", () => {
    expect(
      refundPortions({
        walletAmount: 0,
        paypalAmount: 80,
        paypalRefundStatus: "completed",
      })
    ).toMatchObject({ settled: true });
  });

  it("is not done when neither portion is recorded", () => {
    expect(
      refundPortions({ walletAmount: 20, paypalAmount: 80 })
    ).toMatchObject({ settled: false });
  });

  it("treats a missing record as nothing returned", () => {
    expect(refundPortions(undefined)).toMatchObject({
      walletAmount: 0,
      paypalAmount: 0,
      settled: true,
    });
  });
});

describe("refundCompletionFields", () => {
  it("closes the refund workflow and the request together", () => {
    expect(refundCompletionFields()).toEqual({
      "refundRequest.status": "completed",
      "refundRequest.processedAt": "__SERVER_TS__",
      status: "refunded",
      "statusHistory.refunded": "__SERVER_TS__",
    });
  });
});

describe("roundMoney", () => {
  it("cleans a float sum up to cents before it is stored", () => {
    // 0.1 + 0.2 is 0.30000000000000004; a refund total like that is written
    // back as-is and breaks the next comparison.
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
  });
});
