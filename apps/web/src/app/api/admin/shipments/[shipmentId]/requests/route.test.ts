/**
 * POST /api/admin/shipments/[shipmentId]/requests
 *
 * The consolidation panel's link action, moved behind its route. The pair
 * write is one fact, so the route keeps it one transaction; the tests pin
 * auth, validation, the transactional pair write, and the audit row.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  transactionGet: vi.fn(),
  update: vi.fn(),
  runTransaction: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));
vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: vi.fn((_name: string) => ({
      doc: vi.fn(() => ({})),
    })),
    runTransaction: mocks.runTransaction,
  },
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "__SERVER_TS__",
    arrayUnion: (v: unknown) => ({ __union: v }),
  },
}));
vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: vi.fn(),
}));

import { recordAdminAudit } from "@/lib/adminAudit";
import { POST } from "./route";

const route = (shipmentId = "ship-1") =>
  new NextRequest(
    `http://localhost/api/admin/shipments/${shipmentId}/requests`,
    {
      method: "POST",
      body: JSON.stringify({ requestId: "req-1" }),
      headers: { "content-type": "application/json" },
    }
  );

const withParams = (shipmentId = "ship-1") => ({
  params: Promise.resolve({ shipmentId }),
});

beforeEach(() => {
  mocks.requireAdmin.mockReset().mockResolvedValue({
    uid: "admin-1",
    email: "admin@example.test",
  });
  mocks.getAdminAuthError
    .mockReset()
    .mockReturnValue({ error: "Unauthorized", status: 401 });
  mocks.transactionGet.mockReset().mockImplementation(async (ref: unknown) => {
    // The two reads hit different collections; the mock keys off the path
    // the route's doc() helper produced. Simpler: the shipment read sees
    // its document, the request read sees its own.
    return {
      exists: true,
      data: () =>
        (ref as { path?: string })?.path?.startsWith("requests")
          ? { userId: "user-1" }
          : { userId: "user-1", requestIds: [] },
    };
  });
  mocks.update.mockReset().mockResolvedValue(undefined);
  mocks.runTransaction
    .mockReset()
    .mockImplementation(async (fn: (tx: unknown) => unknown) =>
      fn({ get: mocks.transactionGet, update: mocks.update })
    );
});

describe("POST /api/admin/shipments/[shipmentId]/requests", () => {
  it("requires an admin", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("unauthorized"));

    const response = await POST(route(), withParams());

    expect(response.status).toBe(401);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("rejects a body without a requestId", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/admin/shipments/ship-1/requests", {
        method: "POST",
        body: JSON.stringify({}),
        headers: { "content-type": "application/json" },
      }),
      withParams()
    );

    expect(response.status).toBe(400);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("answers 404 when the shipment does not exist", async () => {
    mocks.transactionGet.mockResolvedValue({
      exists: false,
      data: () => undefined,
    });

    const response = await POST(route(), withParams());

    expect(response.status).toBe(404);
  });

  it("answers 404 when the request document is gone", async () => {
    mocks.transactionGet
      .mockResolvedValueOnce({
        exists: true,
        data: () => ({ userId: "user-1", requestIds: [] }),
      })
      .mockResolvedValueOnce({ exists: false, data: () => undefined });

    const response = await POST(route(), withParams());

    expect(response.status).toBe(404);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("answers 409 when the request belongs to a different customer", async () => {
    mocks.transactionGet
      .mockResolvedValueOnce({
        exists: true,
        data: () => ({ userId: "user-1", requestIds: [] }),
      })
      .mockResolvedValueOnce({
        exists: true,
        data: () => ({ userId: "user-2" }),
      });

    const response = await POST(route(), withParams());

    expect(response.status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("answers 400 for a malformed shipment id", async () => {
    const response = await POST(route("../escape"), withParams("../escape"));

    expect(response.status).toBe(400);
  });

  it("writes the pair inside one transaction", async () => {
    const response = await POST(route(), withParams());

    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledTimes(2);
    expect(mocks.update.mock.calls[0][1]).toEqual(
      expect.objectContaining({ requestIds: { __union: "req-1" } })
    );
    expect(mocks.update.mock.calls[1][1]).toEqual(
      expect.objectContaining({
        consolidation: expect.objectContaining({
          enabled: true,
          shipmentId: "ship-1",
        }),
      })
    );
  });

  it("records an audit row", async () => {
    await POST(route(), withParams());

    expect(recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUid: "admin-1",
        action: "shipment.request_added",
        targetType: "shipment",
        targetId: "ship-1",
        detail: { requestId: "req-1" },
      })
    );
  });
});
