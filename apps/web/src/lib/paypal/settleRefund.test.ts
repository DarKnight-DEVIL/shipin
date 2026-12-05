/**
 * The single-transaction refund settlement.
 *
 * The property worth testing is the one the old two-endpoint flow could not
 * give: after any successful call there is no state where one portion was
 * returned and the other is still owed. The failure cases matter as much —
 * a refund recorded twice, or one recorded for the wrong amount, has to refuse
 * before the first write.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  requestGet: vi.fn(),
  walletGet: vi.fn(),
  registryGet: vi.fn(),
  txSet: vi.fn(),
  txUpdate: vi.fn(),
  runTransaction: vi.fn(),
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    // Analytics counters are addressed by path, not through a collection.
    doc: (path: string) => ({ id: path }),
    collection: (name: string) => ({
      doc: (id: string) => ({
        __kind: name,
        id,
        path: `${name}/${id}`,
        set: mocks.txSet,
        update: mocks.txUpdate,
      }),
    }),
    runTransaction: mocks.runTransaction,
  },
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "__SERVER_TS__",
    increment: (value: number) => `__INC_${value}__`,
  },
}));

import { settleRefund } from "./settleRefund";

const requestRef = { __kind: "requests", id: "req-1" };
const walletTransactionRef = { __kind: "walletTransactions", id: "ledger-1" };

const refundRequest = (overrides: Record<string, unknown> = {}) => ({
  status: "requested",
  amount: 120,
  walletAmount: 20,
  paypalAmount: 100,
  reason: "Damaged on arrival",
  ...overrides,
});

const requestDocument = (overrides: Record<string, unknown> = {}) => ({
  userId: "user-1",
  refundRequest: refundRequest(overrides),
});

const input = (overrides: Record<string, unknown> = {}) => ({
  requestRef: requestRef as never,
  paypal: { transactionId: "tx-1", amount: 100 },
  walletTransactionRef: walletTransactionRef as never,
  actor: { uid: "admin-1", email: "admin@shipin.test" },
  ...overrides,
});

const writes = () => ({
  wallet: mocks.txSet.mock.calls.find(
    ([ref]) => (ref as { __kind?: string }).__kind === "wallets"
  ),
  ledger: mocks.txSet.mock.calls.find(
    ([ref]) => (ref as { __kind?: string }).__kind === "walletTransactions"
  ),
  registry: mocks.txSet.mock.calls.find(
    ([ref]) =>
      (ref as { __kind?: string }).__kind === "paypalRefundTransactions"
  ),
  request: mocks.txUpdate.mock.calls[0],
});

beforeEach(() => {
  mocks.requestGet.mockReset();
  mocks.registryGet.mockReset().mockResolvedValue({ exists: false });
  mocks.walletGet
    .mockReset()
    .mockResolvedValue({ exists: true, data: () => ({ balance: 50 }) });
  mocks.txSet.mockReset();
  mocks.txUpdate.mockReset();
  mocks.runTransaction
    .mockReset()
    .mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        get: async (ref: { __kind?: string }) => {
          if (ref.__kind === "requests") return mocks.requestGet();
          if (ref.__kind === "wallets") return mocks.walletGet();
          return mocks.registryGet();
        },
        set: mocks.txSet,
        update: mocks.txUpdate,
      })
    );
});

describe("settleRefund", () => {
  it("settles both portions and closes the refund in one transaction", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => requestDocument(),
    });

    await expect(settleRefund(input())).resolves.toEqual({
      ok: true,
      walletCredited: 20,
      paypalRecorded: 100,
    });

    // Wallet credited, ledger written, PayPal registered — all in this commit.
    expect(writes().wallet?.[1]).toMatchObject({
      balance: 70,
      balanceMinor: 7000,
    });
    expect(writes().ledger?.[1]).toMatchObject({
      type: "refund",
      amount: 20,
      amountMinor: 2000,
      requestId: "req-1",
      description: "Damaged on arrival",
    });
    expect(writes().registry?.[1]).toMatchObject({
      transactionId: "tx-1",
      requestId: "req-1",
      kind: "full",
      amount: 100,
    });
    expect(writes().request?.[1]).toMatchObject({
      "refundRequest.walletStatus": "completed",
      "refundRequest.walletTransactionId": "ledger-1",
      "refundRequest.paypalRefundStatus": "completed",
      "refundRequest.paypalRefundAmount": 100,
      "refundRequest.paypalRefundTransactionId": "tx-1",
      "refundRequest.status": "completed",
      status: "refunded",
    });
  });

  it("does not credit a wallet portion that is already done", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => requestDocument({ walletStatus: "completed" }),
    });

    await expect(settleRefund(input())).resolves.toMatchObject({
      ok: true,
      walletCredited: 0,
      paypalRecorded: 100,
    });

    expect(writes().wallet).toBeUndefined();
    expect(writes().ledger).toBeUndefined();
    expect(writes().request?.[1]).not.toHaveProperty(
      "refundRequest.walletStatus"
    );
  });

  it("settles a wallet-only refund and closes it", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => requestDocument({ paypalAmount: 0 }),
    });

    await expect(settleRefund(input({ paypal: undefined }))).resolves.toEqual({
      ok: true,
      walletCredited: 20,
      paypalRecorded: 0,
    });

    expect(writes().wallet?.[1]).toMatchObject({ balance: 70 });
    expect(writes().ledger?.[1]).toMatchObject({ amount: 20, type: "refund" });
    // Nothing was returned through PayPal, so no transaction is registered.
    expect(writes().registry).toBeUndefined();
    expect(writes().request?.[1]).toMatchObject({
      "refundRequest.walletStatus": "completed",
      "refundRequest.status": "completed",
      status: "refunded",
    });
    expect(writes().request?.[1]).not.toHaveProperty(
      "refundRequest.paypalRefundStatus"
    );
  });

  it("refuses a wallet-only call while the PayPal share is still owed", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => requestDocument(),
    });

    await expect(
      settleRefund(input({ paypal: undefined }))
    ).resolves.toMatchObject({
      ok: false,
      status: 400,
      code: "PAYPAL_PORTION_OUTSTANDING",
    });

    // Nothing was committed: the wallet share cannot land on its own.
    expect(mocks.txSet).not.toHaveBeenCalled();
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("completes a refund that has no wallet portion", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => requestDocument({ walletAmount: 0 }),
    });

    await expect(settleRefund(input())).resolves.toMatchObject({
      ok: true,
      walletCredited: 0,
      paypalRecorded: 100,
    });
    expect(writes().wallet).toBeUndefined();
  });

  it("refuses an amount that is not the PayPal portion, before writing", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => requestDocument(),
    });

    await expect(
      settleRefund(input({ paypal: { transactionId: "tx-1", amount: 50 } }))
    ).resolves.toMatchObject({ ok: false, code: "REFUND_AMOUNT_MISMATCH" });

    expect(mocks.txSet).not.toHaveBeenCalled();
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("refuses a PayPal refund that was already registered", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => requestDocument(),
    });
    mocks.registryGet.mockResolvedValue({ exists: true });

    await expect(settleRefund(input())).resolves.toMatchObject({
      ok: false,
      status: 409,
      code: "DUPLICATE_TRANSACTION",
    });
    expect(mocks.txSet).not.toHaveBeenCalled();
  });

  it("refuses a refund that is already completed", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => requestDocument({ status: "completed" }),
    });

    await expect(settleRefund(input())).resolves.toMatchObject({
      ok: false,
      status: 400,
      code: "REFUND_ALREADY_COMPLETED",
    });
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("refuses amounts that a later partial refund has already returned", async () => {
    /*
     * The amounts were fixed when the refund was raised; a partial refund then
     * took 40.00 out of the same wallet source. Paying the recorded 20.00 wallet
     * share on top returns money the customer already has, and the request is
     * still "purchased" in between, so no status check catches it.
     */
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => ({
        ...requestDocument(),
        payment: { walletAmount: 50, paypalAmount: 100 },
        partialRefunds: [
          { amount: 40, walletRefundAmount: 40, paypalRefundAmount: 0 },
        ],
      }),
    });

    await expect(settleRefund(input())).resolves.toMatchObject({
      ok: false,
      status: 409,
      code: "REFUND_AMOUNT_CHANGED",
    });
    expect(mocks.txSet).not.toHaveBeenCalled();
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("settles when partial refunds left exactly what this refund owes", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => ({
        ...requestDocument(),
        payment: { walletAmount: 50, paypalAmount: 100 },
        partialRefunds: [
          { amount: 30, walletRefundAmount: 30, paypalRefundAmount: 0 },
        ],
      }),
    });

    await expect(settleRefund(input())).resolves.toMatchObject({ ok: true });
  });

  it("refuses a refund with no PayPal portion", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => requestDocument({ paypalAmount: 0, walletAmount: 120 }),
    });

    await expect(settleRefund(input())).resolves.toMatchObject({
      ok: false,
      status: 400,
      code: "PAYPAL_PORTION_MISSING",
    });
    expect(mocks.txSet).not.toHaveBeenCalled();
  });

  it("refuses a PayPal portion that has already been recorded", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: true,
      data: () => requestDocument({ paypalRefundStatus: "completed" }),
    });

    await expect(settleRefund(input())).resolves.toMatchObject({
      ok: false,
      code: "PAYPAL_ALREADY_RECORDED",
    });
    expect(mocks.txSet).not.toHaveBeenCalled();
  });

  it("404s when the request is gone", async () => {
    mocks.requestGet.mockResolvedValue({
      exists: false,
      data: () => undefined,
    });

    await expect(settleRefund(input())).resolves.toMatchObject({
      ok: false,
      status: 404,
      code: "REQUEST_NOT_FOUND",
    });
  });
});
