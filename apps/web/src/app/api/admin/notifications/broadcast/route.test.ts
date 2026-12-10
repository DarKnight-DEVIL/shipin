import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  usersPages: [] as { empty: boolean; size: number; docs: unknown[] }[],
  usersCall: 0,
  cursorCalls: vi.fn(),
  batchCreate: vi.fn(),
  batchCommit: vi.fn(),
  listUsers: vi.fn(),
  recordAdminAudit: vi.fn(),
  isFeatureEnabled: vi.fn(),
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
        const query: Record<string, unknown> = {};
        for (const method of ["where", "limit"]) {
          query[method] = () => query;
        }
        query.startAfter = (cursor: unknown) => {
          mocks.cursorCalls(cursor);
          return query;
        };
        query.get = async () => {
          const index = mocks.usersCall;
          mocks.usersCall += 1;
          // Reading past the provided pages returns an empty snapshot - which is
          // exactly how Firestore tells a draining scan the audience ended. A
          // clamp to the last page instead made a full final page (size equal to
          // the page limit) loop forever, because a full page is indistinguishable
          // from "more pages exist".
          return mocks.usersPages[index] ?? page([]);
        };
        return query;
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

vi.mock("@/lib/featureFlags", () => ({
  isFeatureEnabled: mocks.isFeatureEnabled,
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

const page = (docs: unknown[]) => ({
  empty: docs.length === 0,
  size: docs.length,
  docs,
});

const audience = (...pages: unknown[][]) => {
  mocks.usersPages = pages.map(page);
  mocks.usersCall = 0;
};

const customers = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, index) =>
    userDoc(`${prefix}-${index + 1}`, { role: "customer" })
  );

describe("POST /api/admin/notifications/broadcast", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) {
      if (typeof fn === "function" && "mockReset" in fn) fn.mockReset();
    }
    mocks.usersCall = 0;
    mocks.requireAdmin.mockResolvedValue({
      uid: "admin-1",
      email: "admin@shipin.test",
    });
    mocks.getAdminAuthError.mockReturnValue({
      status: 403,
      error: "Access denied.",
    });
    mocks.isFeatureEnabled.mockResolvedValue(true);
    audience([
      userDoc("u-1", { role: "customer" }),
      userDoc("u-2", {
        role: "customer",
        notificationPreferences: { channels: { inApp: false } },
      }),
    ]);
    mocks.batchCreate.mockReturnThis();
    mocks.batchCommit.mockResolvedValue(undefined);
    mocks.recordAdminAudit.mockResolvedValue(undefined);
  });

  it("refuses a caller without administrator access", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("ADMIN_ACCESS_REQUIRED"));

    const res = await POST(
      POST_REQUEST({
        title: "Price update",
        message: "Rates change Monday.",
        audience: "all",
      })
    );

    expect(res.status).toBe(403);
    expect(mocks.batchCommit).not.toHaveBeenCalled();
  });

  it("requires a title, message and audience", async () => {
    const res = await POST(POST_REQUEST({ title: "x", message: "y" }));

    expect(res.status).toBe(400);
  });

  it("stops at the kill switch with 503 before scanning any audience", async () => {
    mocks.isFeatureEnabled.mockResolvedValue(false);

    const res = await POST(
      POST_REQUEST({
        title: "Price update",
        message: "Rates change Monday.",
        audience: "all",
      })
    );

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("FEATURE_DISABLED");
    expect(mocks.batchCommit).not.toHaveBeenCalled();
    expect(mocks.recordAdminAudit).not.toHaveBeenCalled();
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
    audience([
      userDoc("u-1", { role: "customer" }),
      userDoc("u-3", { role: "customer", suspended: true }),
      userDoc("u-4", { role: "customer", deletedAt: new Date() }),
    ]);

    const res = await POST(
      POST_REQUEST({
        title: "Price update",
        message: "Rates change Monday.",
        audience: "all",
      })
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

  it("keeps looking past an ineligible first page for a filtered audience", async () => {
    // 500 unverified customers fill the first page. Capping the raw query before
    // filtering meant the verified customer on page two was never considered.
    audience(customers(500, "unverified"), [
      userDoc("verified-1", { role: "customer" }),
    ]);
    mocks.listUsers.mockResolvedValue({
      users: [{ uid: "verified-1", emailVerified: true }],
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
    expect(body.sent).toBe(1);
    expect(mocks.batchCreate).toHaveBeenCalledWith(
      "notification-doc-ref",
      expect.objectContaining({ userId: "verified-1" })
    );
    // Page two was requested after the last document of page one.
    expect(mocks.cursorCalls).toHaveBeenCalledTimes(1);
    expect(mocks.cursorCalls).toHaveBeenCalledWith(
      expect.objectContaining({ id: "unverified-500" })
    );
  });

  it("drains the whole audience in batched commits when it exceeds one batch", async () => {
    // 500 customers, none opted out: the drain loop keeps scanning and
    // committing past the first 400, so an announcement reaches everyone short
    // of the per-call ceiling instead of stopping at an arbitrary page.
    audience(customers(500, "u"));

    const res = await POST(
      POST_REQUEST({
        title: "Price update",
        message: "Rates change Monday.",
        audience: "all",
      })
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.sent).toBe(500);
    expect(body.hasMore).toBe(false);
    // 500 recipients in batches of 400: two commits, the second carrying the
    // remaining 100.
    expect(mocks.batchCommit).toHaveBeenCalledTimes(2);
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({ sent: 500, hasMore: false }),
      })
    );
  });

  it("stops at the per-call ceiling and says the audience held more", async () => {
    // MAX_RECIPIENTS + 1 eligible customers: the scan stops at the ceiling, and
    // the one past it proves the audience held more than one call can carry.
    audience(customers(5001, "u"));

    const res = await POST(
      POST_REQUEST({
        title: "Price update",
        message: "Rates change Monday.",
        audience: "all",
      })
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.sent).toBe(5000);
    expect(body.hasMore).toBe(true);
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({ sent: 5000, hasMore: true }),
      })
    );
  });

  it("reports no more accounts when the audience ends at the batch", async () => {
    audience(customers(400, "u"));

    const res = await POST(
      POST_REQUEST({
        title: "Price update",
        message: "Rates change Monday.",
        audience: "all",
      })
    );
    const body = await res.json();

    expect(body.sent).toBe(400);
    expect(body.hasMore).toBe(false);
  });
});
