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
  mocks.transactionGet.mockReset().mockResolvedValue({
    exists: true,
    data: () => ({ requestIds: [] }),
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
    // The shipment exists; the transaction's update of the request side is
    // what fails. transaction.update is synchronous in the SDK — failures
    // surface at the call, not as a rejected promise.
    mocks.update.mockImplementation(() => {
      throw new Error(
        "No document to update: projects/test/databases/(default)/documents/requests/req-1"
      );
    });

    const response = await POST(route(), withParams());

    expect(response.status).toBe(404);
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
