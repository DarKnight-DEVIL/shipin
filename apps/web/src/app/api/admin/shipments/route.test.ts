/**
 * POST /api/admin/shipments
 *
 * The consolidation panel's create action, moved behind its route. The
 * tests pin auth, body validation, the initial document state, and the
 * audit row.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  add: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));
vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: vi.fn(() => ({
      add: mocks.add,
    })),
  },
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "__SERVER_TS__" },
}));
vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: vi.fn(),
}));

import { recordAdminAudit } from "@/lib/adminAudit";
import { POST } from "./route";

const request = (body: unknown) =>
  new NextRequest("http://localhost/api/admin/shipments", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  mocks.requireAdmin.mockReset().mockResolvedValue({
    uid: "admin-1",
    email: "admin@example.test",
  });
  mocks.getAdminAuthError
    .mockReset()
    .mockReturnValue({ error: "Unauthorized", status: 401 });
  mocks.add.mockReset().mockResolvedValue({ id: "ship-1" });
});

describe("POST /api/admin/shipments", () => {
  it("requires an admin", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("unauthorized"));

    const response = await POST(request({ userId: "user-1" }));

    expect(response.status).toBe(401);
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it("rejects a body without a userId", async () => {
    const response = await POST(request({}));

    expect(response.status).toBe(400);
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it("rejects unknown body keys", async () => {
    const response = await POST(request({ userId: "user-1", extra: 1 }));

    expect(response.status).toBe(400);
  });

  it("creates an empty building-state shipment and returns its id", async () => {
    const response = await POST(request({ userId: "user-1" }));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      success: true,
      shipmentId: "ship-1",
    });
    expect(mocks.add).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        requestIds: [],
        status: "building",
      })
    );
  });

  it("records an audit row", async () => {
    await POST(request({ userId: "user-1" }));

    expect(recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUid: "admin-1",
        action: "shipment.created",
        targetType: "shipment",
        targetId: "ship-1",
      })
    );
  });
});
