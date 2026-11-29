import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  usersGet: vi.fn(),
  batchCreate: vi.fn(),
  batchCommit: vi.fn(),
  listUsers: vi.fn(),
  recordAdminAudit: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminAuth: { listUsers: mocks.listUsers },
  adminDb: {
    collection: (name: string) => {
      if (name === "users") {
        return {
          where: () => ({
            limit: () => ({ get: mocks.usersGet }),
          }),
        };
      }
      // notifications
      return {
        doc: () => "notification-doc-ref",
      };
    },
    batch: () => ({ create: mocks.batchCreate, commit: mocks.batchCommit }),
  },
}));

vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: mocks.recordAdminAudit,
}));

import { POST } from "./route";

const POST_REQUEST = (body: unknown) =>
  new NextRequest("http://localhost:3000/api/admin/notifications/broadcast", {
    method: "POST",
    body: JSON.stringify(body),
  });

const userDoc = (id: string, data: Record<string, unknown>) => ({
  id,
  ref: { id },
  data: () => data,
});

describe("POST /api/admin/notifications/broadcast", () => {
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
    mocks.usersGet.mockResolvedValue({
      empty: false,
      size: 2,
      docs: [
        userDoc("u-1", { role: "customer" }),
        userDoc("u-2", {
          role: "customer",
          notificationPreferences: { channels: { inApp: false } },
        }),
      ],
    });
    mocks.batchCreate.mockReturnThis();
    mocks.batchCommit.mockResolvedValue(undefined);
    mocks.recordAdminAudit.mockResolvedValue(undefined);
  });

  it("refuses a caller without administrator access", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("ADMIN_ACCESS_REQUIRED"));

    const res = await POST(
      POST_REQUEST({ title: "Price update", message: "Rates change Monday.", audience: "all" })
    );

    expect(res.status).toBe(403);
    expect(mocks.batchCommit).not.toHaveBeenCalled();
  });

  it("requires a title, message and audience", async () => {
    const res = await POST(POST_REQUEST({ title: "x", message: "y" }));

    expect(res.status).toBe(400);
  });

  it("honours per-user opt-outs and writes to the shared collection", async () => {
    const res = await POST(
      POST_REQUEST({
        title: "Price update",
        message: "Rates change Monday.",
        audience: "all",
      })
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    // u-2 turned in-app notifications off; only u-1 receives it.
    expect(body.sent).toBe(1);
    expect(mocks.batchCreate).toHaveBeenCalledTimes(1);
    expect(mocks.batchCreate).toHaveBeenCalledWith(
      "notification-doc-ref",
      expect.objectContaining({ userId: "u-1", type: "system", read: false })
    );
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "notification.broadcast" })
    );
  });

  it("skips suspended and deleted profiles", async () => {
    mocks.usersGet.mockResolvedValue({
      empty: false,
      size: 2,
      docs: [
        userDoc("u-1", { role: "customer" }),
        userDoc("u-3", { role: "customer", suspended: true }),
      ],
    });

    const res = await POST(
      POST_REQUEST({ title: "Price update", message: "Rates change Monday.", audience: "all" })
    );
    const body = await res.json();

    expect(body.sent).toBe(1);
  });

  it("filters the verified audience through Auth, not Firestore", async () => {
    mocks.listUsers.mockResolvedValue({
      users: [
        { uid: "u-1", emailVerified: true },
        { uid: "u-2", emailVerified: true },
      ],
      pageToken: undefined,
    });

    const res = await POST(
      POST_REQUEST({
        title: "Price update",
        message: "Rates change Monday.",
        audience: "verified",
      })
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    // Both are verified; u-2 still opted out of in-app, so one lands.
    expect(body.sent).toBe(1);
  });
});
