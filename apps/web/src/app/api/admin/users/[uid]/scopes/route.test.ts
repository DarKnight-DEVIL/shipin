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

import { PATCH } from "./route";

const PATCH_REQUEST = (body: unknown) =>
  new NextRequest("http://localhost:3000/api/admin/users/admin-2/scopes", {
    method: "PATCH",
    body: JSON.stringify(body),
  });

const context = (uid: string) => ({ params: Promise.resolve({ uid }) });

describe("PATCH /api/admin/users/[uid]/scopes", () => {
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
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({ role: "admin" }),
    });
    mocks.update.mockResolvedValue(undefined);
    mocks.recordAdminAudit.mockResolvedValue(undefined);
  });

  it("refuses a caller without the users scope", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("ADMIN_SCOPE_REQUIRED"));

    const res = await PATCH(
      PATCH_REQUEST({ scopes: ["money"] }),
      context("admin-2")
    );

    expect(res.status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses an admin changing their own capabilities", async () => {
    const res = await PATCH(
      PATCH_REQUEST({ scopes: ["money"] }),
      context("admin-1")
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.code).toBe("SELF_MODIFICATION");
  });

  it("refuses an unknown capability", async () => {
    const res = await PATCH(
      PATCH_REQUEST({ scopes: ["everything"] }),
      context("admin-2")
    );

    expect(res.status).toBe(400);
  });

  it("answers 404 for an unknown user", async () => {
    mocks.get.mockResolvedValue({ exists: false, data: () => ({}) });

    const res = await PATCH(
      PATCH_REQUEST({ scopes: ["money"] }),
      context("ghost")
    );

    expect(res.status).toBe(404);
  });

  it("refuses scopes on a customer account", async () => {
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({ role: "customer" }),
    });

    const res = await PATCH(
      PATCH_REQUEST({ scopes: ["money"] }),
      context("cust-1")
    );
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.code).toBe("NOT_AN_ADMIN");
  });

  it("replaces the whole list and audits before and after", async () => {
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({ role: "admin", adminScopes: ["support"] }),
    });

    const res = await PATCH(
      PATCH_REQUEST({ scopes: ["money", "reports"] }),
      context("admin-2")
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.scopes).toEqual(["money", "reports"]);
    expect(mocks.update).toHaveBeenCalledWith({
      adminScopes: ["money", "reports"],
      updatedAt: expect.any(Date),
    });
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.scopes_changed",
        targetId: "admin-2",
        detail: { previous: ["support"], scopes: ["money", "reports"] },
      })
    );
  });

  it("removes the field entirely for full access, not an empty array", async () => {
    const res = await PATCH(
      PATCH_REQUEST({ scopes: [] }),
      context("admin-2")
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.scopes).toEqual([]);
    const written = mocks.update.mock.calls[0][0];
    expect(written.adminScopes).toBe("__DELETE__");
  });
});
