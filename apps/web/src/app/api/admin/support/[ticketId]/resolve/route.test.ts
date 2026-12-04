/**
 * POST /api/admin/support/[ticketId]/resolve
 *
 * The admin resolve action, moved behind its route. The tests pin auth,
 * the 404 for a foreign id, the idempotent no-op on an already-resolved
 * ticket, the write itself, and the audit row.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));
vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({ get: mocks.get, update: mocks.update })),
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

const route = (ticketId = "t-1") =>
  new NextRequest(`http://localhost/api/admin/support/${ticketId}/resolve`, {
    method: "POST",
  });

const withParams = (ticketId = "t-1") => ({
  params: Promise.resolve({ ticketId }),
});

const stored = (data: Record<string, unknown>) => ({
  exists: true,
  data: () => data,
});

beforeEach(() => {
  mocks.requireAdmin.mockReset().mockResolvedValue({
    uid: "admin-1",
    email: "admin@example.test",
  });
  mocks.getAdminAuthError
    .mockReset()
    .mockReturnValue({ error: "Unauthorized", status: 401 });
  mocks.get
    .mockReset()
    .mockResolvedValue(stored({ status: "open", customerId: "user-1" }));
  mocks.update.mockReset().mockResolvedValue(undefined);
});

describe("POST /api/admin/support/[ticketId]/resolve", () => {
  it("requires an admin", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("unauthorized"));

    const response = await POST(route(), withParams());

    expect(response.status).toBe(401);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("answers 404 for a missing ticket", async () => {
    mocks.get.mockResolvedValue({ exists: false, data: () => undefined });

    const response = await POST(route(), withParams());

    expect(response.status).toBe(404);
  });

  it("resolves the ticket and records the audit row", async () => {
    const response = await POST(route(), withParams());

    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "resolved" })
    );
    expect(recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUid: "admin-1",
        action: "support.ticket_resolved",
        targetType: "supportTicket",
        targetId: "t-1",
      })
    );
  });

  it("is a no-op on an already-resolved ticket", async () => {
    mocks.get.mockResolvedValue(stored({ status: "resolved" }));

    const response = await POST(route(), withParams());

    expect(response.status).toBe(200);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(recordAdminAudit).not.toHaveBeenCalled();
  });
});
