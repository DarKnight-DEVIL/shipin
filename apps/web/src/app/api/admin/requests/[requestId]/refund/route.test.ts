import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  commit: vi.fn(),
  recordAdminAudit: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    // Analytics counters are addressed by path, not through a collection.
    doc: (path: string) => ({ id: path }),
    collection: () => ({
      doc: () => ({ get: mocks.get, update: mocks.update, set: mocks.set }),
    }),
    batch: () => ({
      update: mocks.update,
      set: mocks.set,
      commit: mocks.commit,
    }),
  },
}));

vi.mock("@/lib/adminAudit", () => ({
  __esModule: true,
  default: vi.fn(),
  recordAdminAudit: mocks.recordAdminAudit,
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

const request = () =>
  new NextRequest("http://localhost/api/admin/requests/req-1/refund", {
    method: "POST",
  });

const purchased = {
  status: "purchased",
  payment: { amountPaid: 120, walletAmount: 20, paypalAmount: 100 },
};

const respondWith = (data: Record<string, unknown> | undefined) =>
  mocks.get.mockResolvedValue({
    exists: data !== undefined,
    data: () => data,
  });

beforeEach(() => {
  mocks.requireAdmin
    .mockReset()
    .mockResolvedValue({ uid: "admin", email: undefined });
  mocks.getAdminAuthError
    .mockReset()
    .mockReturnValue({ status: 500, error: "Internal error" });
  mocks.update.mockReset().mockResolvedValue(undefined);
  mocks.set.mockReset();
  mocks.commit.mockReset().mockResolvedValue(undefined);
  mocks.recordAdminAudit.mockReset().mockResolvedValue(undefined);
  respondWith(purchased);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/admin/requests/[requestId]/refund", () => {
  it("passes a non-500 auth failure through", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("nope"));
    mocks.getAdminAuthError.mockReturnValue({
      status: 401,
      error: "Authentication required.",
    });

    const response = await POST(request(), context());

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Authentication required.",
    });
  });

  it("maps a known auth message even when the helper reports 500", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("USER_PROFILE_NOT_FOUND"));

    const response = await POST(request(), context());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Internal error",
    });
  });

  it("turns unexpected failures into a generic error", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("boom"));

    const response = await POST(request(), context());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Unable to initiate admin refund.",
    });
    expect(console.error).toHaveBeenCalledWith(
      "Admin refund initiation error:",
      expect.any(Error)
    );
  });

  it("requires a request id", async () => {
    const response = await POST(request(), context(""));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "Request ID is required.",
    });
  });

  it("404s for an unknown request", async () => {
    respondWith(undefined);

    const response = await POST(request(), context());

    expect(response.status).toBe(404);
  });

  it("only refunds purchased orders", async () => {
    respondWith({ status: "delivered", payment: { amountPaid: 10 } });

    const response = await POST(request(), context());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "An admin refund can only be initiated for a purchased request.",
    });
  });

  it("refuses a duplicate refund workflow", async () => {
    respondWith({ ...purchased, refundRequest: { status: "requested" } });

    const response = await POST(request(), context());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "A refund workflow already exists for this request.",
    });
  });

  it("requires a recorded payment", async () => {
    respondWith({ status: "purchased" });

    const response = await POST(request(), context());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "No payment was found for this request.",
    });
  });

  it("derives the refundable amount from the wallet/PayPal split when amountPaid is missing", async () => {
    respondWith({
      status: "purchased",
      payment: { walletAmount: 5, paypalAmount: 5 },
    });

    const response = await POST(request(), context());

    // The split is the source of truth for what can be returned; a missing
    // amountPaid does not make a valid breakdown unrefundable.
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      refundRequest: { amount: 10, walletAmount: 5, paypalAmount: 5 },
    });
  });

  it("refuses when nothing remains refundable", async () => {
    respondWith({ status: "purchased", payment: { amount: 0 } });

    const response = await POST(request(), context());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "This request has already been refunded in full.",
    });
  });

  it("refuses a corrupt negative breakdown instead of paying it", async () => {
    respondWith({
      status: "purchased",
      payment: { amountPaid: 100, walletAmount: -5 },
    });

    const response = await POST(request(), context());

    // The negative share is clamped to zero, which leaves nothing refundable:
    // no money moves and the operator sees a refusal, not a silent $0 split.
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "This request has already been refunded in full.",
    });
  });

  it("creates the admin-initiated refund workflow", async () => {
    const response = await POST(request(), context());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      requestId: "req-1",
      status: "refund_requested",
      refundRequest: {
        status: "requested",
        amount: 120,
        walletAmount: 20,
        paypalAmount: 100,
      },
    });
    const updateCall = mocks.update.mock.calls[0][1];
    expect(updateCall).toMatchObject({
      status: "refund_requested",
      refundRequest: {
        status: "requested",
        preference: "original_sources",
        amount: 120,
        walletAmount: 20,
        paypalAmount: 100,
      },
    });
    expect(updateCall["statusHistory.refund_requested"]).toBe("__SERVER_TS__");
    expect(updateCall.updatedAt).toBe("__SERVER_TS__");
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUid: "admin",
        actorEmail: undefined,
        action: "refund.initiated",
        targetType: "request",
        targetId: "req-1",
        detail: { amount: 120, walletAmount: 20, paypalAmount: 100 },
      })
    );
  });

  it("refuses a payment whose split records nothing refundable", async () => {
    // The old behaviour normalised a missing breakdown to zero and initiated a
    // refund for the full amountPaid with both portions at zero — which the
    // settlement would then mark completed having returned nothing. Refusing
    // is the only honest answer.
    respondWith({ status: "purchased", payment: { amountPaid: 60 } });

    const response = await POST(request(), context());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "This request has already been refunded in full.",
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refunds only the remainder after partial refunds", async () => {
    // The P1 defect: the split came from the original payment, so a full
    // refund after a partial refund paid the wallet and PayPal shares again —
    // $130 returned on a $100 payment. The remainder is derived from the
    // recorded partial refunds instead.
    respondWith({
      status: "purchased",
      payment: { amountPaid: 120, walletAmount: 20, paypalAmount: 100 },
      partialRefunds: [
        {
          amount: 30,
          walletRefundAmount: 20,
          paypalRefundAmount: 10,
          method: "original_payment",
        },
      ],
      totalRefundedAmount: 30,
    });

    const response = await POST(request(), context());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      refundRequest: {
        status: "requested",
        amount: 90,
        walletAmount: 0,
        paypalAmount: 90,
      },
    });
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "refund.initiated",
        detail: { amount: 90, walletAmount: 0, paypalAmount: 90 },
      })
    );
  });

  it("refuses when partial refunds have already returned everything", async () => {
    respondWith({
      status: "purchased",
      payment: { amountPaid: 120, walletAmount: 20, paypalAmount: 100 },
      partialRefunds: [
        {
          amount: 120,
          walletRefundAmount: 20,
          paypalRefundAmount: 100,
          method: "original_payment",
        },
      ],
      totalRefundedAmount: 120,
    });

    const response = await POST(request(), context());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: "This request has already been refunded in full.",
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("does not return a 200 when recordAdminAudit rejects", async () => {
    mocks.recordAdminAudit.mockRejectedValue(new Error("write-failed"));

    const response = await POST(request(), context());

    expect(response.status).not.toBe(200);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});
