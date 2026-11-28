/**
 * The wallet credit.
 *
 * A credit is a balance update plus a ledger entry, and they only mean anything
 * together. These cases pin the shapes both writers depend on: the balance is
 * added in minor units, the wallet's own currency survives, and the ledger row
 * carries who did it and what it was for.
 */

import { describe, it, expect, vi } from "vitest";

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "__SERVER_TS__" },
}));

import { creditWallet } from "./creditWallet";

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

const walletRef = { id: "wallets/user-1" };
const ledgerRef = { id: "walletTransactions/credit-1" };

const baseInput = (overrides: Record<string, unknown> = {}) => ({
  transaction: undefined as never,
  walletRef: walletRef as never,
  ledgerRef: ledgerRef as never,
  userId: "user-1",
  amount: 20,
  type: "refund" as const,
  description: "Partial refund",
  requestId: "req-1",
  createdBy: "admin-1",
  ...overrides,
});

describe("creditWallet", () => {
  it("adds the amount in minor units and keeps the wallet's currency", async () => {
    const { transaction, writes } = fakeTransaction({
      exists: true,
      data: () => ({ balance: 50, currency: "INR" }),
    });

    const change = await creditWallet(baseInput({ transaction }));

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
    });
    expect(change).toEqual({
      previousBalanceMinor: 5000,
      balanceMinor: 7000,
      previousBalance: 50,
      balance: 70,
    });
  });

  it("records an admin email when one is given, and an explicit null as null", async () => {
    const withEmail = fakeTransaction({
      exists: true,
      data: () => ({ balance: 0 }),
    });

    await creditWallet(
      baseInput({ transaction: withEmail.transaction, createdByEmail: null })
    );

    expect(withEmail.writes[1].data).toHaveProperty("createdByEmail", null);
  });

  it("does not record an admin email for a customer-initiated credit", async () => {
    const { transaction, writes } = fakeTransaction({
      exists: true,
      data: () => ({ balance: 0 }),
    });

    await creditWallet(baseInput({ transaction, createdBy: "user-1" }));

    expect(writes[1].data).not.toHaveProperty("createdByEmail");
  });

  it("defaults a missing wallet to a zero USD balance", async () => {
    const { transaction, writes } = fakeTransaction({
      exists: false,
      data: () => undefined,
    });

    const change = await creditWallet(
      baseInput({ transaction, amount: 12.5, type: "admin_credit" })
    );

    expect(writes[0].data).toMatchObject({
      balance: 12.5,
      balanceMinor: 1250,
      currency: "USD",
    });
    expect(writes[1].data).toMatchObject({ type: "admin_credit" });
    expect(change.previousBalanceMinor).toBe(0);
  });

  it("lets the caller add ledger fields that depend on the new balance", async () => {
    const { transaction, writes } = fakeTransaction({
      exists: true,
      data: () => ({ balance: 10 }),
    });

    await creditWallet(
      baseInput({
        transaction,
        ledgerExtras: (change: { balance: number }) => ({
          replayResponse: { newBalance: change.balance },
        }),
      })
    );

    expect(writes[1].data).toMatchObject({
      replayResponse: { newBalance: 30 },
    });
  });

  it("refuses a negative stored balance", async () => {
    const { transaction } = fakeTransaction({
      exists: true,
      data: () => ({ balance: -5 }),
    });

    await expect(creditWallet(baseInput({ transaction }))).rejects.toThrow(
      "INVALID_WALLET_BALANCE"
    );
  });
});
