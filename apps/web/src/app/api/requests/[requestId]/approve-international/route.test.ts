/**
 * POST /api/requests/[requestId]/approve-international
 *
 * The customer's own approval action. The tests pin the three things the
 * route exists to enforce: ownership (a foreign id is a 404, not a 403),
 * the state machine (only `warehouse_received` + the approval preference
 * may move), and the write itself (transactional, with the storage clock).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAuthWithProfile: vi.fn(),
  deniedByPolicy: vi.fn(),
  get: vi.fn(),
  transactionGet: vi.fn(),
  update: vi.fn(),
  runTransaction: vi.fn(),
}));

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal()),
  requireAuthWithProfile: mocks.requireAuthWithProfile,
}));

vi.mock("@/lib/policyGuard", () => ({
  deniedByPolicy: mocks.deniedByPolicy,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({
        get: mocks.get,
      })),
    })),
    runTransaction: mocks.runTransaction,
  },
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "__SERVER_TS__" },
}));

import { POST } from "./route";

const route = (requestId: string) =>
  new NextRequest(
    `http://localhost/api/requests/${requestId}/approve-international`,
    {
      method: "POST",
    }
  );

// The params promise Next 16 hands the handler.
const withParams = (requestId: string) => ({
  params: Promise.resolve({ requestId }),
});

const requestDoc = (overrides: Record<string, unknown> = {}) => ({
  userId: "user-1",
  status: "warehouse_received",
  serviceSelections: { shippingPreference: "approval" },
  ...overrides,
});

beforeEach(() => {
  mocks.requireAuthWithProfile.mockReset().mockResolvedValue({
    token: { uid: "user-1" },
    profile: { uid: "user-1", role: "customer" },
  });
  mocks.deniedByPolicy.mockReset().mockReturnValue(false);
  mocks.get.mockReset().mockResolvedValue({
    exists: true,
    data: () => requestDoc(),
  });
  mocks.transactionGet.mockReset().mockResolvedValue({
    exists: true,
    data: () => requestDoc(),
  });
  mocks.update.mockReset().mockResolvedValue(undefined);
  mocks.runTransaction
    .mockReset()
    .mockImplementation(async (fn: (tx: unknown) => unknown) =>
      fn({ get: mocks.transactionGet, update: mocks.update })
    );
});

describe("POST /api/requests/[requestId]/approve-international", () => {
  it("requires a signed-in customer", async () => {
    mocks.requireAuthWithProfile.mockResolvedValue(
      new NextResponse("{ error: 'unauthorized' }", { status: 401 })
    );

    const response = await POST(route("req-1"), withParams("req-1"));

    expect(response.status).toBe(401);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("answers 404 for a foreign request id, like a missing one", async () => {
    mocks.deniedByPolicy.mockReturnValue(true);

    const response = await POST(route("req-1"), withParams("req-1"));

    expect(response.status).toBe(404);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("answers 404 when the request does not exist", async () => {
    mocks.get.mockResolvedValue({ exists: false, data: () => undefined });

    const response = await POST(route("req-1"), withParams("req-1"));

    expect(response.status).toBe(404);
  });

  it("answers 409 when the request is not waiting for approval", async () => {
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => requestDoc({ status: "quoted" }),
    });

    const response = await POST(route("req-1"), withParams("req-1"));

    expect(response.status).toBe(409);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("answers 409 when the customer did not choose the approval flow", async () => {
    mocks.get.mockResolvedValue({
      exists: true,
      data: () =>
        requestDoc({
          serviceSelections: { shippingPreference: "auto" },
        }),
    });

    const response = await POST(route("req-1"), withParams("req-1"));

    expect(response.status).toBe(409);
  });

  it("moves the request and starts the storage clock in one transaction", async () => {
    const response = await POST(route("req-1"), withParams("req-1"));

    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        status: "ready_for_international_shipping",
        "warehouse.approvedAt": "__SERVER_TS__",
        storage: { startedAt: "__SERVER_TS__" },
      })
    );
  });

  it("answers 409 when the state moved between the check and the write", async () => {
    // The pre-check saw warehouse_received; inside the transaction it is
    // already approved (an admin acted concurrently).
    mocks.transactionGet.mockResolvedValue({
      exists: true,
      data: () => requestDoc({ status: "ready_for_international_shipping" }),
    });

    const response = await POST(route("req-1"), withParams("req-1"));

    expect(response.status).toBe(409);
  });
});
