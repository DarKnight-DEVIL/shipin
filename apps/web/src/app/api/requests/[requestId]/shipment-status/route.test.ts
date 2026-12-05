import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  commit: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireAdmin: mocks.requireAdmin,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: () => ({
      doc: (id: string) => ({
        id,
        get: mocks.get,
        update: mocks.update,
        set: mocks.set,
      }),
    }),
    doc: (path: string) => ({ id: path, set: mocks.set }),
    batch: () => ({
      update: mocks.update,
      set: mocks.set,
      commit: mocks.commit,
    }),
  },
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "__SERVER_TS__",
    increment: (value: number) => `__INC_${value}__`,
  },
}));

import { PATCH } from "./route";

const context = (requestId = "req-1") => ({
  params: Promise.resolve({ requestId }),
});

const patch = (payload: unknown) =>
  new NextRequest("http://localhost/api/requests/req-1/shipment-status", {
    method: "PATCH",
    body: JSON.stringify(payload),
    headers: { "Content-Type": "application/json" },
  });

const respondWith = (data: Record<string, unknown> | undefined) =>
  mocks.get.mockResolvedValue({ exists: data !== undefined, data: () => data });

beforeEach(() => {
  mocks.requireAdmin.mockReset().mockResolvedValue({ uid: "admin-1" });
  mocks.update.mockReset().mockResolvedValue(undefined);
  mocks.set.mockReset();
  mocks.commit.mockReset().mockResolvedValue(undefined);
  respondWith({ status: "packed" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("PATCH /api/requests/[requestId]/shipment-status", () => {
  it("returns the auth response for a non-admin caller", async () => {
    mocks.requireAdmin.mockResolvedValue(
      NextResponse.json({ success: false }, { status: 403 })
    );

    const response = await PATCH(patch({ status: "shipped" }), context());

    expect(response.status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("moves packed → shipped and stamps tracking times", async () => {
    const response = await PATCH(patch({ status: "shipped" }), context());

    expect(response.status).toBe(200);
    const update = mocks.update.mock.calls[0][1];
    expect(update.status).toBe("shipped");
    expect(update["statusHistory.shipped"]).toBe("__SERVER_TS__");
    expect(update["tracking.shippedAt"]).toBe("__SERVER_TS__");
  });

  it("moves the status counters in the same write as the shipment", async () => {
    const response = await PATCH(patch({ status: "shipped" }), context());

    expect(response.status).toBe(200);
    expect(mocks.commit).toHaveBeenCalledTimes(1);
    const counter = mocks.set.mock.calls.find(
      ([ref]) => (ref as { id: string }).id === "analytics/current"
    );
    expect(counter?.[1]).toEqual({
      // Nested, the shape the backfill writes: a dotted key would be stored as
      // a field whose name contains a dot and read as drift by the nightly check.
      byStatus: { packed: "__INC_-1__", shipped: "__INC_1__" },
    });
  });

  it("refuses to skip a shipment step", async () => {
    respondWith({ status: "packed" });

    const response = await PATCH(patch({ status: "delivered" }), context());

    expect(response.status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses shipment progress before packing", async () => {
    respondWith({ status: "warehouse_received" });

    const response = await PATCH(patch({ status: "shipped" }), context());

    expect(response.status).toBe(409);
  });

  it("treats a repeated status as success", async () => {
    respondWith({ status: "shipped" });

    const response = await PATCH(patch({ status: "shipped" }), context());
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.unchanged).toBe(true);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects a status outside the shipment set", async () => {
    const response = await PATCH(patch({ status: "paid" }), context());

    expect(response.status).toBe(400);
  });

  it("rejects a non-JSON body", async () => {
    const request = new NextRequest(
      "http://localhost/api/requests/req-1/shipment-status",
      {
        method: "PATCH",
        body: "nope",
        headers: { "Content-Type": "application/json" },
      }
    );

    const response = await PATCH(request, context());

    expect(response.status).toBe(400);
  });

  it("returns 404 for an unknown request", async () => {
    respondWith(undefined);

    const response = await PATCH(patch({ status: "shipped" }), context());

    expect(response.status).toBe(404);
  });
});
