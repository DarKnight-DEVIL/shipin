import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  runTransaction: vi.fn(),
  requestGet: vi.fn(),
  walletGet: vi.fn(),
  registryGet: vi.fn(),
  txSet: vi.fn(),
  txUpdate: vi.fn(),
  recordAdminAudit: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));

vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: mocks.recordAdminAudit,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    // Analytics counters are addressed by path, not through a collection.
    doc: (path: string) => ({ id: path }),
    collection: (name: string) => ({
      doc: (documentId?: string) => {
        // Firestore mints an id for .doc(); the ledger ref relies on it.
        const id = documentId ?? "generated-1";

        return {
          __kind: name,
          id,
          get: async () => {
            if (name === "requests") return mocks.requestGet();
            if (name === "wallets") return mocks.walletGet();
            return mocks.registryGet();
          },
          set: mocks.txSet,
          update: mocks.txUpdate,
        };
      },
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

import { POST } from "./route";

const context = (requestId = "req-1") => ({
  params: Promise.resolve({ requestId }),
});

const request = (body: unknown = {}, token: string | null = "token-1") =>
  new NextRequest("http://localhost/api/admin/requests/req-1/refund/settle", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const refundRequest = (overrides: Record<string, unknown> = {}) => ({
  status: "requested",
  preference: "original_sources",
  amount: 120,
  walletAmount: 20,
  paypalAmount: 100,
  ...overrides,
});

const respondWith = (data?: Record<string, unknown>) =>
  mocks.requestGet.mockResolvedValue({
    exists: data !== undefined,
    data: () => data,
  });

const written = (kind: string) =>
  mocks.txSet.mock.calls.find(
    ([ref]) => (ref as { __kind?: string }).__kind === kind
  )?.[1] as Record<string, unknown> | undefined;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.requireAdmin
    .mockReset()
    .mockResolvedValue({ uid: "admin-1", email: "admin@shipin.test" });
  mocks.getAdminAuthError
    .mockReset()
    .mockReturnValue({ status: 401, error: "Authentication required." });
  mocks.registryGet.mockReset().mockResolvedValue({ exists: false });
  mocks.walletGet
    .mockReset()
    .mockResolvedValue({ exists: true, data: () => ({ balance: 50 }) });
  mocks.txSet.mockReset();
  mocks.txUpdate.mockReset();
  mocks.recordAdminAudit.mockReset().mockResolvedValue(undefined);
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
  mocks.requestGet.mockReset();
  respondWith({
    status: "refund_requested",
    userId: "user-1",
    refundRequest: refundRequest(),
  });
});

describe("POST /api/admin/requests/[requestId]/refund/settle", () => {
  it("passes an authentication failure through as 401", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("AUTHENTICATION_REQUIRED"));

    const response = await POST(request(), context());

    expect(response.status).toBe(401);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("requires the admin role", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("ADMIN_ACCESS_REQUIRED"));
    mocks.getAdminAuthError.mockReturnValue({
      status: 403,
      error: "Administrator access required.",
    });

    const response = await POST(request(), context());

    expect(response.status).toBe(403);
  });

  it("rejects an invalid request id", async () => {
    const response = await POST(request(), context(""));

    expect(response.status).toBe(400);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("rejects a PayPal body with only one of its two fields", async () => {
    const noId = await POST(request({ amount: 100 }), context());
    const noAmount = await POST(request({ transactionId: "tx-1" }), context());

    expect([noId.status, noAmount.status]).toEqual([400, 400]);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("404s for an unknown request", async () => {
    respondWith(undefined);

    const response = await POST(request(), context());

    expect(response.status).toBe(404);
  });

  it("rejects a request with no refund workflow", async () => {
    respondWith({ status: "purchased" });

    const response = await POST(request(), context());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "No refund workflow exists for this request.",
    });
  });

  it("settles a wallet-only refund from an empty body", async () => {
    respondWith({
      status: "refund_requested",
      userId: "user-1",
      refundRequest: refundRequest({ paypalAmount: 0 }),
    });

    const response = await POST(request({}), context());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      requestId: "req-1",
      refund: {
        status: "completed",
        walletCredited: 20,
        paypalAmount: 0,
        transactionId: null,
      },
    });

    // Wallet credited, ledger written, refund closed — and no PayPal registry
    // row, because no PayPal money moved.
    expect(written("wallets")).toMatchObject({ balance: 70 });
    expect(written("walletTransactions")).toMatchObject({
      amount: 20,
      type: "refund",
    });
    expect(written("paypalRefundTransactions")).toBeUndefined();
    expect(mocks.txUpdate.mock.calls[0][1]).toMatchObject({
      "refundRequest.walletStatus": "completed",
      "refundRequest.status": "completed",
      status: "refunded",
    });
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "refund.settled",
        detail: {
          walletCredited: 20,
          paypalAmount: 0,
          transactionId: null,
        },
      })
    );
  });

  it("refuses a wallet-only call while the PayPal share is still owed", async () => {
    // The wallet page cannot half-settle a refund: only the PayPal call, which
    // records both portions in one transaction, may proceed.
    const response = await POST(request({}), context());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "PAYPAL_PORTION_OUTSTANDING",
    });
    expect(mocks.txSet).not.toHaveBeenCalled();
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("settles both portions in one transaction", async () => {
    const response = await POST(
      request({ amount: 100, transactionId: "tx-1" }),
      context()
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      refund: {
        status: "completed",
        walletCredited: 20,
        paypalAmount: 100,
        transactionId: "tx-1",
      },
    });

    expect(written("wallets")).toMatchObject({ balance: 70 });
    expect(written("paypalRefundTransactions")).toMatchObject({
      transactionId: "tx-1",
      requestId: "req-1",
      kind: "full",
      amount: 100,
    });
    expect(mocks.txUpdate.mock.calls[0][1]).toMatchObject({
      "refundRequest.walletStatus": "completed",
      "refundRequest.paypalRefundStatus": "completed",
      "refundRequest.status": "completed",
      status: "refunded",
    });
  });

  it("rejects a PayPal amount that is not the PayPal share", async () => {
    const response = await POST(
      request({ amount: 50, transactionId: "tx-1" }),
      context()
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "REFUND_AMOUNT_MISMATCH",
    });
    expect(mocks.txSet).not.toHaveBeenCalled();
  });

  it("rejects a PayPal transaction that is already registered", async () => {
    mocks.registryGet.mockResolvedValue({ exists: true });

    const response = await POST(
      request({ amount: 100, transactionId: "tx-1" }),
      context()
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      code: "DUPLICATE_TRANSACTION",
    });
    expect(mocks.txSet).not.toHaveBeenCalled();
  });

  it("rejects a refund that is already completed", async () => {
    respondWith({
      userId: "user-1",
      refundRequest: refundRequest({ status: "completed" }),
    });

    const response = await POST(
      request({ amount: 100, transactionId: "tx-1" }),
      context()
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "REFUND_ALREADY_COMPLETED",
    });
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });
});
