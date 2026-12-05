import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  txGet: vi.fn(),
  txSet: vi.fn(),
  txUpdate: vi.fn(),
  runTransaction: vi.fn(),
  pendingRefundQuery: vi.fn(),
  partialRefundQuery: vi.fn(),
  readIdempotencyKey: vi.fn(),
  readIdempotentResponse: vi.fn(),
  rememberIdempotentResponse: vi.fn(),
  recordAdminAudit: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));
vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: (name: string) => ({
      doc: (id?: string) => {
        if (name === "users") return { id, __kind: "user" };
        if (name === "wallets") return { id, __kind: "wallet" };
        if (name === "requests") return { id, __kind: "request" };
        return { id: id ?? "wtx-1", __kind: "wtx" };
      },
      // The two advisories on manual credits: an open full refund, and a partial
      // refund awaiting payment. Keyed on the field the second `where` filters, so
      // a test can arm one without the other.
      ...(name === "requests"
        ? {
            where: () => ({
              where: (field: string) => ({
                limit: () => ({
                  get:
                    field === "partialRefundOffer.status"
                      ? mocks.partialRefundQuery
                      : mocks.pendingRefundQuery,
                }),
              }),
            }),
          }
        : {}),
    }),
    runTransaction: mocks.runTransaction,
  },
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "__SERVER_TS__" },
}));

/*
 * The idempotency store is Redis-only, and these tests run without one: the
 * real module would fail open and never replay. Mocked so the replay and
 * remember branches are reachable; readIdempotencyKey mirrors the real
 * header read (see lib/idempotency.ts).
 */
vi.mock("@/lib/idempotency", () => ({
  readIdempotencyKey: mocks.readIdempotencyKey,
  readIdempotentResponse: mocks.readIdempotentResponse,
  rememberIdempotentResponse: mocks.rememberIdempotentResponse,
}));

// Mocked so the audit row's detail (the pending-refund acknowledgement) is
// assertable; the real write would no-op through the Firestore mock's missing
// collection(...).add.
vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: mocks.recordAdminAudit,
}));

import { POST } from "./route";

const request = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest("http://localhost/api/admin/wallet/credit", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const snap = (data: Record<string, unknown> | undefined) => ({
  exists: data !== undefined,
  data: () => data,
});

const customer = { role: "customer" };

/** A pending refund document, as the advisory query returns it. */
const pendingRefund = (id: string, walletAmount: number) => ({
  id,
  ref: { __kind: "request", id },
  get: (path: string) =>
    path === "refundRequest.walletAmount" ? walletAmount : undefined,
});

/** An accepted partial-refund offer, as its advisory query returns it. */
const partialOffer = (
  id: string,
  amount: number,
  payment: { wallet: number; paypal: number }
) => ({
  id,
  ref: { __kind: "request", id },
  get: (path: string) => {
    if (path === "partialRefundOffer.amount") return amount;
    if (path === "payment.walletAmount") return payment.wallet;
    if (path === "payment.paypalAmount") return payment.paypal;
    if (path === "partialRefunds") return [];
    return undefined;
  },
});

const snapshots = (overrides: {
  customer?: Record<string, unknown> | undefined;
  wallet?: Record<string, unknown> | undefined;
  request?: Record<string, unknown> | undefined;
  ledger?: Record<string, unknown> | undefined;
}) => {
  const state = {
    customer,
    wallet: { balance: 10, currency: "EUR" },
    request: undefined,
    ledger: undefined,
    ...overrides,
  };

  mocks.txGet.mockImplementation(async (ref: { __kind?: string }) => {
    if (ref.__kind === "user") return snap(state.customer);
    if (ref.__kind === "wallet") return snap(state.wallet);
    if (ref.__kind === "wtx") return snap(state.ledger);
    return snap(state.request);
  });
};

beforeEach(() => {
  mocks.requireAdmin
    .mockReset()
    .mockResolvedValue({ uid: "admin-1", email: "a@x.com" });
  mocks.getAdminAuthError
    .mockReset()
    .mockReturnValue({ status: 500, error: "Internal error" });
  snapshots({});
  mocks.txSet.mockReset();
  mocks.txUpdate.mockReset();
  mocks.readIdempotencyKey.mockReset().mockReturnValue(null);
  mocks.readIdempotentResponse.mockReset().mockResolvedValue(null);
  mocks.pendingRefundQuery.mockReset().mockResolvedValue({ empty: true });
  mocks.partialRefundQuery
    .mockReset()
    .mockResolvedValue({ empty: true, docs: [] });
  mocks.rememberIdempotentResponse.mockReset().mockResolvedValue(undefined);
  mocks.recordAdminAudit.mockReset().mockResolvedValue(undefined);
  mocks.runTransaction
    .mockReset()
    .mockImplementation(async (cb: (tx: unknown) => unknown) =>
      cb({ get: mocks.txGet, set: mocks.txSet, update: mocks.txUpdate })
    );
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/admin/wallet/credit", () => {
  it("passes admin auth failures through", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("ADMIN_ACCESS_REQUIRED"));
    mocks.getAdminAuthError.mockReturnValue({
      status: 403,
      error: "Admin access required.",
    });

    const response = await POST(
      request({ customerId: "customer-1", amount: 10 })
    );

    expect(response.status).toBe(403);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("maps a known auth message reported as 500", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("AUTHENTICATION_REQUIRED"));

    const response = await POST(
      request({ customerId: "customer-1", amount: 10 })
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Internal error",
    });
  });

  it("rejects a blank customer id", async () => {
    const response = await POST(request({ customerId: "   ", amount: 10 }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Invalid request body.",
    });
  });

  it("requires a positive amount", async () => {
    const zero = await POST(request({ customerId: "customer-1", amount: 0 }));
    const bad = await POST(
      request({ customerId: "customer-1", amount: "abc" })
    );

    expect([zero.status, bad.status]).toEqual([400, 400]);
  });

  it("caps a single credit at 10,000 by default", async () => {
    const response = await POST(
      request({ customerId: "customer-1", amount: 10001 })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      code: "CREDIT_LIMIT_EXCEEDED",
      limit: 10000,
      error: "A maximum of 10,000 credits can be added at once.",
    });
  });

  it("allows exactly the limit", async () => {
    const response = await POST(
      request({ customerId: "customer-1", amount: 10000 })
    );

    // A rail that also rejects the limit itself is off by one for whoever reads it.
    expect(response.status).not.toBe(400);
  });

  it("uses the configured limit, and says which one applied", async () => {
    vi.stubEnv("WALLET_CREDIT_MAX", "25000");

    try {
      const over = await POST(
        request({ customerId: "customer-1", amount: 25001 })
      );
      const body = await over.json();

      expect(over.status).toBe(400);
      expect(body).toMatchObject({
        code: "CREDIT_LIMIT_EXCEEDED",
        limit: 25000,
      });
      // The message names the limit that applied, not a stale hardcoded 10,000.
      expect(body.error).toBe(
        "A maximum of 25,000 credits can be added at once."
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("404s when the customer does not exist", async () => {
    snapshots({ customer: undefined });

    const response = await POST(
      request({ customerId: "customer-1", amount: 10 })
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Customer could not be found.",
    });
  });

  it("refuses to credit an admin account", async () => {
    snapshots({ customer: { role: "admin" } });

    const response = await POST(request({ customerId: "admin-9", amount: 10 }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error:
        "Admin accounts cannot be credited through customer wallet management.",
    });
  });

  it("credits a wallet written in integer minor units", async () => {
    // ADR-0008, phase 2: after the wallet migration the document holds
    // `balanceMinor`. The credit has to read either representation, or a
    // migrated customer gets a balance computed from zero.
    snapshots({ wallet: { balanceMinor: 1000, currency: "EUR" } });

    const response = await POST(
      request({ customerId: "customer-1", amount: 15.55 })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        success: true,
        customerId: "customer-1",
        previousBalance: 10,
        creditAdded: 15.55,
        newBalance: 25.55,
      })
    );
  });

  it("refuses a corrupted wallet balance", async () => {
    snapshots({ wallet: { balance: -5 } });

    const response = await POST(
      request({ customerId: "customer-1", amount: 10 })
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "The customer's wallet balance is invalid.",
    });
  });

  it("adds an admin credit and records the audit trail", async () => {
    const response = await POST(
      request({
        customerId: "customer-1",
        amount: 15.55,
        description: "  Goodwill  ",
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      customerId: "customer-1",
      previousBalance: 10,
      creditAdded: 15.55,
      newBalance: 25.55,
      transactionId: "wtx-1",
      type: "admin_credit",
    });
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ __kind: "wallet" }),
      {
        balance: 25.55,
        balanceMinor: 2555,
        currency: "EUR",
        updatedAt: "__SERVER_TS__",
      },
      { merge: true }
    );
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ id: "wtx-1" }),
      expect.objectContaining({
        userId: "customer-1",
        type: "admin_credit",
        amount: 15.55,
        balanceAfter: 25.55,
        amountMinor: 1555,
        balanceAfterMinor: 2555,
        description: "Goodwill",
        requestId: null,
        createdBy: "admin-1",
      })
    );
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("replays a stored result instead of crediting again", async () => {
    // The caller retried with the same idempotency key: the first attempt's
    // response comes back untouched, and no ledger row is written a second time.
    mocks.readIdempotencyKey.mockReturnValue("retry-key-1");
    mocks.readIdempotentResponse.mockResolvedValue({
      status: 200,
      body: { success: true, replayed: true },
    });

    const response = await POST(
      request(
        { customerId: "customer-1", amount: 15.55 },
        { "idempotency-key": "retry-key-1" }
      )
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      replayed: true,
    });
    expect(mocks.runTransaction).not.toHaveBeenCalled();
    expect(mocks.rememberIdempotentResponse).not.toHaveBeenCalled();
  });

  it("records the result so a retried request can replay it", async () => {
    mocks.readIdempotencyKey.mockReturnValue("retry-key-2");

    const response = await POST(
      request(
        { customerId: "customer-1", amount: 15.55 },
        { "idempotency-key": "retry-key-2" }
      )
    );

    expect(response.status).toBe(200);
    expect(mocks.rememberIdempotentResponse).toHaveBeenCalledWith(
      {
        uid: "admin-1",
        scope: "admin.wallet.credit",
        key: "retry-key-2",
      },
      {
        status: 200,
        body: expect.objectContaining({
          success: true,
          customerId: "customer-1",
          newBalance: 25.55,
        }),
      }
    );
  });

  it("refuses a credit while a refund is pending unless the admin acknowledges", async () => {
    // The credit is unlinked from the pending refund, so completing that
    // refund later credits the wallet a second time. A passive warning lives
    // in a transient toast and leaves no trace; the gate makes the
    // acknowledgement an explicit, audited decision.
    mocks.pendingRefundQuery.mockResolvedValue({
      empty: false,
      docs: [pendingRefund("req-1", 50)],
    });

    const response = await POST(
      request({ customerId: "customer-1", amount: 15.55 })
    );

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe("PENDING_REFUND_ACK_REQUIRED");
    expect(body.error).toContain("pending refund request");
    expect(body.error).toContain('"force": true');
    // Nothing was issued: no wallet write, no ledger row, no audit row.
    expect(mocks.txSet).not.toHaveBeenCalled();
    expect(mocks.recordAdminAudit).not.toHaveBeenCalled();
  });

  it("credits a pending-refund customer when the acknowledgement is explicit", async () => {
    // A goodwill credit while a refund is pending is legitimate — the gate
    // exists so it is a decision, not a surprise. 15.55 does not cover the
    // refund's 50.00 wallet share, so the credit stays unlinked: the refund
    // still owes what it fixed. The warning says so, and the audit row records
    // the acknowledgement.
    mocks.pendingRefundQuery.mockResolvedValue({
      empty: false,
      docs: [pendingRefund("req-1", 50)],
    });

    const response = await POST(
      request({ customerId: "customer-1", amount: 15.55, force: true })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.warning).toContain("pending refund request");
    expect(body.warning).toContain("credit the wallet again");
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "wallet.credit",
        targetId: "customer-1",
        detail: expect.objectContaining({
          pendingRefundAcknowledged: true,
        }),
      })
    );
    // Nothing was marked returned, so the refund will credit the share itself.
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("records the wallet share as returned when the credit covers it", async () => {
    /*
     * The double-pay this route used to create: the admin pays the customer the
     * wallet half of a pending refund, then the refund settles and pays it again
     * — two legitimate ledger rows, a balance that still equals its ledger, and
     * nothing for the nightly sweep to see. Marking the portion on the request in
     * the same transaction as the money is what closes it.
     */
    mocks.pendingRefundQuery.mockResolvedValue({
      empty: false,
      docs: [pendingRefund("req-1", 50)],
    });

    const response = await POST(
      request({ customerId: "customer-1", amount: 50, force: true })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.warning).toContain("recorded as returned");

    expect(mocks.txUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: "req-1" }),
      expect.objectContaining({
        "refundRequest.walletStatus": "completed",
        "refundRequest.walletTransactionId": "wtx-1",
        "refundRequest.walletCreditSource": "admin_credit",
      })
    );

    // The ledger row names the refund it settled, so the credit does not read as
    // an unrelated gift.
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ id: "wtx-1" }),
      expect.objectContaining({ requestId: "req-1" })
    );

    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({
          pendingRefundAcknowledged: true,
          refundWalletPortionCredited: true,
          linkedRefundId: "req-1",
        }),
      })
    );
  });

  it("does not link a credit to an open refund that owes no wallet portion", async () => {
    // A PayPal-only refund has nothing for a wallet credit to settle, so the
    // credit is an ordinary one and the refund keeps its own wallet logic.
    mocks.pendingRefundQuery.mockResolvedValue({
      empty: false,
      docs: [pendingRefund("req-1", 0)],
    });

    const response = await POST(
      request({ customerId: "customer-1", amount: 50, force: true })
    );

    expect(response.status).toBe(200);
    expect(mocks.txUpdate).not.toHaveBeenCalled();
    expect((await response.json()).warning).toContain(
      "credit the wallet again"
    );
  });

  it("refuses a credit while a partial refund is awaiting payment", async () => {
    /*
     * A partial refund lives on `partialRefundOffer`, not `refundRequest`, so the
     * original advisory could not see it: the admin got no warning at all and
     * completing the offer would pay the wallet portion again. The warning names
     * that amount, computed with the same split the completion uses.
     */
    mocks.partialRefundQuery.mockResolvedValue({
      empty: false,
      docs: [partialOffer("req-2", 30, { wallet: 50, paypal: 54.7 })],
    });

    const response = await POST(
      request({ customerId: "customer-1", amount: 20 })
    );

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain("partial refund awaiting payment");
    expect(body.error).toContain("30.00");
    expect(body.error).toContain('"force": true');
    expect(mocks.txSet).not.toHaveBeenCalled();
  });

  it("records the partial refund it was acknowledged over", async () => {
    mocks.partialRefundQuery.mockResolvedValue({
      empty: false,
      docs: [partialOffer("req-2", 30, { wallet: 50, paypal: 54.7 })],
    });

    const response = await POST(
      request({ customerId: "customer-1", amount: 20, force: true })
    );

    expect(response.status).toBe(200);
    expect((await response.json()).warning).toContain(
      "partial refund awaiting payment"
    );

    /*
     * The credit is a gift, so nothing is marked as refunded — the offer's wallet
     * portion is still paid by the completion. The audit row is what makes the
     * decision visible afterwards.
     */
    expect(mocks.txUpdate).not.toHaveBeenCalled();
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({
          pendingPartialRefundAcknowledged: true,
          partialRefundIds: ["req-2"],
          duplicateWalletAmount: 30,
        }),
      })
    );
  });

  it("does not warn when the customer has no pending refund", async () => {
    const response = await POST(
      request({ customerId: "customer-1", amount: 15.55 })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.warning).toBeUndefined();
  });

  it("replays the stored response when a concurrent duplicate reaches the ledger", async () => {
    mocks.readIdempotencyKey.mockReturnValue("retry-key-3");

    const stored = {
      success: true,
      customerId: "customer-1",
      previousBalance: 10,
      creditAdded: 15.55,
      newBalance: 25.55,
      transactionId: "wtx-ledger",
      type: "admin_credit",
    };

    snapshots({ ledger: { replayResponse: stored } });

    const response = await POST(
      request(
        { customerId: "customer-1", amount: 15.55 },
        { "idempotency-key": "retry-key-3" }
      )
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(stored);
    // The wallet and ledger were not written a second time.
    expect(mocks.txSet).not.toHaveBeenCalled();
    expect(mocks.txUpdate).not.toHaveBeenCalled();
    expect(mocks.rememberIdempotentResponse).not.toHaveBeenCalled();
  });

  it("touches the idempotency store only when the caller sent a key", async () => {
    const response = await POST(
      request({ customerId: "customer-1", amount: 15.55 })
    );

    expect(response.status).toBe(200);
    expect(mocks.readIdempotentResponse).not.toHaveBeenCalled();
    expect(mocks.rememberIdempotentResponse).not.toHaveBeenCalled();
  });

  it("creates a wallet with the default currency when none exists", async () => {
    snapshots({ wallet: undefined });

    const response = await POST(
      request({ customerId: "customer-1", amount: 5 })
    );

    expect(response.status).toBe(200);
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ __kind: "wallet" }),
      expect.objectContaining({ balance: 5, currency: "USD" }),
      { merge: true }
    );
  });

  it("reports unknown failures as a server error", async () => {
    mocks.runTransaction.mockRejectedValue(new Error("boom"));

    const response = await POST(
      request({ customerId: "customer-1", amount: 10 })
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Unable to add wallet credits.",
    });
  });

  it("reports an unreadable body as a bad request", async () => {
    const response = await POST(request("not json"));

    expect(response.status).toBe(400);
  });
});
