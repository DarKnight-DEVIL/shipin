import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  recordAdminAudit: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: () => ({
      doc: () => ({ get: mocks.get, update: mocks.update }),
    }),
  },
}));

vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: mocks.recordAdminAudit,
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    delete: () => "__DELETE__",
    serverTimestamp: () => "__SERVER_TS__",
  },
}));

import { POST } from "./route";

const POST_REQUEST = (body: unknown) =>
  new NextRequest("http://localhost:3000/api/admin/users/cust-1/block", {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const context = (uid: string) => ({ params: Promise.resolve({ uid }) });

describe("POST /api/admin/users/[uid]/block", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    mocks.requireAdmin.mockResolvedValue({
      uid: "admin-1",
      email: "admin@shipin.test",
    });
    mocks.getAdminAuthError.mockReturnValue({
      status: 403,
      error: "Access denied.",
    });
    mocks.get.mockResolvedValue({ exists: true, data: () => ({}) });
    mocks.update.mockResolvedValue(undefined);
    mocks.recordAdminAudit.mockResolvedValue(undefined);
  });

  it("refuses a caller who is not an admin with the users scope", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("ADMIN_ACCESS_REQUIRED"));

    const res = await POST(
      POST_REQUEST({ action: "suspend", reason: "chargeback filed" }),
      context("cust-1")
    );

    expect(res.status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses an admin blocking their own account", async () => {
    const res = await POST(
      POST_REQUEST({ action: "suspend", reason: "self test" }),
      context("admin-1")
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.code).toBe("SELF_BLOCK");
  });

  it("requires a written reason", async () => {
    const res = await POST(
      POST_REQUEST({ action: "suspend", reason: "no" }),
      context("cust-1")
    );

    expect(res.status).toBe(400);
  });

  it("answers 404 for an unknown user", async () => {
    mocks.get.mockResolvedValue({ exists: false, data: () => ({}) });

    const res = await POST(
      POST_REQUEST({ action: "suspend", reason: "chargeback filed" }),
      context("ghost")
    );

    expect(res.status).toBe(404);
  });

  it("refuses suspending an already-blocked account", async () => {
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({ suspended: true }),
    });

    const res = await POST(
      POST_REQUEST({ action: "suspend", reason: "chargeback filed" }),
      context("cust-1")
    );
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.code).toBe("ALREADY_IN_STATE");
  });

  it("suspends with the reason recorded and audits the actor", async () => {
    const res = await POST(
      POST_REQUEST({ action: "suspend", reason: "chargeback filed" }),
      context("cust-1")
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.blocked).toBe(true);
    expect(body.status).toBe("suspended");

    const written = mocks.update.mock.calls[0][0];
    expect(written.suspended).toBe(true);
    expect(written.blockReason).toBe("chargeback filed");
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.blocked",
        targetId: "cust-1",
        actorUid: "admin-1",
      })
    );
  });

  it("unsuspending clears every block field, not just the flag", async () => {
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({ suspended: true, blockReason: "old" }),
    });

    const res = await POST(
      POST_REQUEST({ action: "unsuspend", reason: "customer appealed" }),
      context("cust-1")
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.blocked).toBe(false);

    const written = mocks.update.mock.calls[0][0];
    expect(written.suspended).toBe("__DELETE__");
    expect(written.blockReason).toBe("__DELETE__");
    expect(written.blockedBy).toBe("__DELETE__");
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user.unblocked" })
    );
  });
});
