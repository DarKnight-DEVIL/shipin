import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  txGet: vi.fn(),
  txSet: vi.fn(),
  txUpdate: vi.fn(),
  runTransaction: vi.fn(),
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: (name: string) => ({
      doc: (id: string) => ({ id, __kind: name }),
    }),
    // Analytics counters are addressed by path (`analytics/current`).
    doc: (path: string) => ({ id: path }),
    runTransaction: mocks.runTransaction,
  },
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "__SERVER_TS__",
    arrayUnion: (value: unknown) => ({ __UNION: value }),
    increment: (value: number) => `__INC_${value}__`,
  },
}));

import { settleMainPayment } from "./settleMainPayment";

const requestRef = { id: "req-1" };
const paymentOrderRef = { id: "order-1" };

const paymentOrder = {
  userId: "user-1",
  baseAmount: 100,
  totalRequired: 104.7,
  walletApplied: 20,
};

const walletSnap = (balance?: number) => ({
  exists: balance !== undefined,
  data: () => (balance === undefined ? undefined : { balance }),
});

const orderSnap = (data: Record<string, unknown> | undefined) => ({
  exists: true,
  data: () => data,
});

const requestSnap = {
  exists: true,
  data: () => ({ status: "awaiting_payment" }),
};

const input = (overrides: Record<string, unknown> = {}) => ({
  requestRef: requestRef as never,
  paymentOrderRef: paymentOrderRef as never,
  paymentOrder,
  requestId: "req-1",
  orderID: "order-1",
  captureId: "capture-1",
  capturedAmount: 84.7,
  capturedCurrency: "USD",
  expectedPayPalAmount: 84.7,
  ...overrides,
});

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mocks.txGet.mockReset();
  mocks.txSet.mockReset();
  mocks.txUpdate.mockReset();
  mocks.runTransaction
    .mockReset()
    .mockImplementation(async (callback: (transaction: unknown) => unknown) =>
      callback({
        get: mocks.txGet,
        set: mocks.txSet,
        update: mocks.txUpdate,
      })
    );
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("settleMainPayment", () => {
  it("deducts the wallet part and marks the request paid", async () => {
    mocks.txGet
      .mockResolvedValueOnce(walletSnap(100))
      .mockResolvedValueOnce(
        orderSnap({ ...paymentOrder, status: "capturing" })
      )
      .mockResolvedValueOnce(requestSnap);

    await expect(settleMainPayment(input())).resolves.toEqual({
      ok: true,
      paymentMethod: "wallet_and_paypal",
      walletApplied: 20,
      totalRequired: 104.7,
      baseAmount: 100,
      notificationOutboxRef: {
        id: "payment-received_capture-1",
        __kind: "notificationOutbox",
      },
    });

    // Queued with the money movement, not after it: a send that fails later
    // leaves this row for the outbox cron instead of losing the receipt.
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({
        __kind: "notificationOutbox",
        id: "payment-received_capture-1",
      }),
      expect.objectContaining({
        attempts: 0,
        notification: expect.objectContaining({
          userId: "user-1",
          requestId: "req-1",
          type: "payment_received",
          customerName: "Customer",
        }),
      })
    );

    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ __kind: "wallets" }),
      {
        balance: 80,
        balanceMinor: 8000,
        reserved: 0,
        reservedMinor: 0,
        currency: "USD",
        updatedAt: "__SERVER_TS__",
      },
      { merge: true }
    );
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({
        __kind: "walletTransactions",
        id: "paypal_capture-1",
      }),
      {
        userId: "user-1",
        type: "payment",
        amount: -20,
        balanceAfter: 80,
        amountMinor: -2000,
        balanceAfterMinor: 8000,
        requestId: "req-1",
        description: "Request Payment",
        createdAt: "__SERVER_TS__",
      }
    );
    expect(mocks.txUpdate).toHaveBeenCalledWith(requestRef, {
      status: "paid",
      payment: {
        provider: "wallet_and_paypal",
        paymentMethod: "wallet_and_paypal",
        orderId: "order-1",
        captureId: "capture-1",
        amount: 104.7,
        amountPaid: 104.7,
        paypalAmount: 84.7,
        walletAmount: 20,
        quoteAmount: 100,
        currency: "USD",
        status: "completed",
        paidAt: "__SERVER_TS__",
      },
      updatedAt: "__SERVER_TS__",
    });
    expect(mocks.txUpdate).toHaveBeenCalledWith(paymentOrderRef, {
      status: "completed",
      captureId: "capture-1",
      capturedAmount: 84.7,
      capturedCurrency: "USD",
      completedAt: "__SERVER_TS__",
    });
  });

  it("keeps the wallet's own currency", async () => {
    mocks.txGet
      .mockResolvedValueOnce({
        exists: true,
        data: () => ({ balance: 100, currency: "INR" }),
      })
      .mockResolvedValueOnce(orderSnap(paymentOrder))
      .mockResolvedValueOnce(requestSnap);

    await settleMainPayment(input());

    expect(mocks.txSet.mock.calls[0][1].currency).toBe("INR");
  });

  it("does not touch the wallet for a PayPal-only payment", async () => {
    mocks.txGet
      .mockResolvedValueOnce(walletSnap(undefined))
      .mockResolvedValueOnce(
        orderSnap({ ...paymentOrder, walletApplied: 0, totalRequired: 84.7 })
      )
      .mockResolvedValueOnce(requestSnap);

    await expect(
      settleMainPayment(
        input({
          paymentOrder: {
            ...paymentOrder,
            walletApplied: 0,
            totalRequired: 84.7,
          },
          expectedPayPalAmount: 84.7,
        })
      )
    ).resolves.toMatchObject({ ok: true, paymentMethod: "paypal" });

    // No wallet or ledger write — the only transaction write is the receipt row.
    expect(mocks.txSet).not.toHaveBeenCalledWith(
      expect.objectContaining({ __kind: "wallets" }),
      expect.anything(),
      expect.anything()
    );
    expect(mocks.txSet).not.toHaveBeenCalledWith(
      expect.objectContaining({ __kind: "walletTransactions" }),
      expect.anything()
    );
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ __kind: "notificationOutbox" }),
      expect.objectContaining({ attempts: 0 })
    );
    expect(mocks.txUpdate.mock.calls[0][1].payment.provider).toBe("paypal");
  });

  it("treats an order another attempt completed as settled", async () => {
    mocks.txGet
      .mockResolvedValueOnce(walletSnap(100))
      .mockResolvedValueOnce(
        orderSnap({ ...paymentOrder, status: "completed" })
      )
      .mockResolvedValueOnce(requestSnap);

    const result = await settleMainPayment(input());

    expect(result).toMatchObject({ ok: true });
    // The other attempt already queued the receipt; a second row would send the
    // customer two notifications for one payment.
    expect(result.ok && result.notificationOutboxRef).toBeUndefined();
    expect(mocks.txSet).not.toHaveBeenCalled();
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("refuses a stored calculation with no money in it", async () => {
    await expect(
      settleMainPayment(
        input({ paymentOrder: { ...paymentOrder, baseAmount: 0 } })
      )
    ).resolves.toEqual({
      ok: false,
      status: 400,
      error: "The stored payment calculation is invalid.",
    });
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("refuses a stored calculation with no total", async () => {
    await expect(
      settleMainPayment(
        input({ paymentOrder: { ...paymentOrder, totalRequired: 0 } })
      )
    ).resolves.toMatchObject({
      error: "The stored payment calculation is invalid.",
    });
  });

  it("refuses when total minus wallet is not the PayPal amount", async () => {
    await expect(
      settleMainPayment(
        input({ paymentOrder: { ...paymentOrder, walletApplied: 0 } })
      )
    ).resolves.toEqual({
      ok: false,
      status: 400,
      error: "The stored payment calculation could not be verified.",
    });
    expect(consoleError).toHaveBeenCalledWith(
      "Stored payment calculation mismatch:",
      expect.objectContaining({
        baseAmount: 100,
        totalRequired: 104.7,
        walletApplied: 0,
        calculatedPayPalAmount: 104.7,
        expectedPayPalAmount: 84.7,
        orderID: "order-1",
      })
    );
  });

  it("refuses a capture whose amount differs from the payment order", async () => {
    // The sweep passes whatever COMPLETED capture the order carries; the
    // browser and webhook paths assert the amount before calling. Asserting
    // here makes every caller inherit it: a partial capture must never be
    // recorded as amountPaid = totalRequired beside a smaller paypalAmount.
    const result = await settleMainPayment(input({ capturedAmount: 40 }));

    expect(result).toEqual({
      ok: false,
      status: 400,
      error: "The captured amount does not match this payment order.",
    });
    expect(consoleError).toHaveBeenCalledWith(
      "Captured amount does not match the payment order:",
      expect.objectContaining({
        orderID: "order-1",
        expectedPayPalAmount: 84.7,
        capturedAmount: 40,
      })
    );
    // No money moved and nothing was marked.
    expect(mocks.txSet).not.toHaveBeenCalled();
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("throws when the payment order disappeared mid-transaction", async () => {
    mocks.txGet
      .mockResolvedValueOnce(walletSnap(100))
      .mockResolvedValueOnce(orderSnap(undefined))
      .mockResolvedValueOnce(requestSnap);

    await expect(settleMainPayment(input())).rejects.toThrow(
      "PayPal payment order could not be found."
    );
  });

  it("throws when the order changed hands", async () => {
    mocks.txGet
      .mockResolvedValueOnce(walletSnap(100))
      .mockResolvedValueOnce(orderSnap({ ...paymentOrder, userId: "user-2" }))
      .mockResolvedValueOnce(requestSnap);

    await expect(settleMainPayment(input())).rejects.toThrow(
      "Payment ownership verification failed."
    );
  });

  it("refuses a request that is no longer payable", async () => {
    mocks.txGet
      .mockResolvedValueOnce(walletSnap(100))
      .mockResolvedValueOnce(orderSnap(paymentOrder))
      .mockResolvedValueOnce({
        exists: true,
        data: () => ({ status: "refunded" }),
      });

    await expect(settleMainPayment(input())).resolves.toMatchObject({
      ok: false,
      status: 409,
      code: "REQUEST_NOT_PAYABLE",
    });
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("does not debit again when a legacy attempt already wrote the ledger entry", async () => {
    /*
     * A ledger document for this capture on an order that is not completed can
     * only come from an older, non-atomic attempt: the money already left the
     * wallet. Debiting it again charges the customer twice for one payment.
     */
    mocks.txGet
      .mockResolvedValueOnce(walletSnap(30))
      .mockResolvedValueOnce(orderSnap(paymentOrder))
      .mockResolvedValueOnce(requestSnap)
      .mockResolvedValueOnce({ exists: true, data: () => ({ amount: -20 }) });

    const result = await settleMainPayment(input());

    expect(result).toMatchObject({ ok: true });
    expect(mocks.txSet).not.toHaveBeenCalledWith(
      expect.objectContaining({ __kind: "wallets" }),
      expect.anything(),
      expect.anything()
    );
    expect(mocks.txSet).not.toHaveBeenCalledWith(
      expect.objectContaining({ __kind: "walletTransactions" }),
      expect.anything()
    );
    // The settlement itself still lands: request paid, order completed, receipt
    // queued, so the payment is not left half-recorded.
    expect(mocks.txUpdate).toHaveBeenCalledWith(
      requestRef,
      expect.objectContaining({ status: "paid" })
    );
    expect(mocks.txUpdate).toHaveBeenCalledWith(
      paymentOrderRef,
      expect.objectContaining({ status: "completed" })
    );
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ __kind: "notificationOutbox" }),
      expect.objectContaining({ attempts: 0 })
    );
  });

  it("finishes the order mark when the request was already settled", async () => {
    /*
     * The browser capture and this path can both see one capture. Whoever
     * settles second must not move money, and must not leave the order
     * "capturing" for reconciliation to report forever.
     */
    mocks.txGet
      .mockResolvedValueOnce(walletSnap(100))
      .mockResolvedValueOnce(orderSnap(paymentOrder))
      .mockResolvedValueOnce({
        exists: true,
        data: () => ({ status: "paid", payment: { status: "completed" } }),
      })
      .mockResolvedValueOnce({ exists: false, data: () => undefined });

    const result = await settleMainPayment(input());

    expect(result).toMatchObject({ ok: true });
    // No receipt: the path that settled the request queued it already.
    expect(result.ok && result.notificationOutboxRef).toBeUndefined();
    expect(mocks.txSet).not.toHaveBeenCalled();
    expect(mocks.txUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.txUpdate).toHaveBeenCalledWith(paymentOrderRef, {
      status: "completed",
      captureId: "capture-1",
      capturedAmount: 84.7,
      capturedCurrency: "USD",
      completedAt: "__SERVER_TS__",
    });
  });

  it("reports a request that no longer exists as a not-found refusal", async () => {
    /*
     * A retry cannot recreate the request, so this is a refusal rather than an
     * exception: the webhook acknowledges it instead of redelivering for days,
     * and the browser capture answers 404. Reporting it from inside the
     * transaction is also why the webhook no longer reads the request itself.
     */
    mocks.txGet
      .mockResolvedValueOnce(walletSnap(100))
      .mockResolvedValueOnce(orderSnap(paymentOrder))
      .mockResolvedValueOnce({ exists: false, data: () => undefined })
      .mockResolvedValueOnce({ exists: false, data: () => undefined });

    await expect(settleMainPayment(input())).resolves.toEqual({
      ok: false,
      status: 404,
      error: "Request for this payment could not be found.",
      code: "REQUEST_NOT_FOUND",
    });
    expect(mocks.txSet).not.toHaveBeenCalled();
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("throws when the wallet no longer covers its share", async () => {
    mocks.txGet
      .mockResolvedValueOnce(walletSnap(5))
      .mockResolvedValueOnce(orderSnap(paymentOrder))
      .mockResolvedValueOnce(requestSnap);

    await expect(settleMainPayment(input())).rejects.toThrow(
      "Insufficient wallet balance to complete this payment."
    );
  });
});
