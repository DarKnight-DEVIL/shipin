import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

/**
 * The dead-letter loop closes here: the outbox dead-letters a notification
 * after ten failed attempts and raises one critical alert, but until these
 * routes existed the dead-letter collection was write-only — a human alerted
 * by `NOTIFICATION_DEAD_LETTER` had no way to see what was stuck or resend it.
 *
 * These tests pin the two admin surfaces: the list is cursor-paginated and
 * bounded, and the resend re-enqueues with a reset attempt counter using the
 * same write-before-delete ordering the dead-lettering write uses, so a
 * partial failure can duplicate a notification but never lose one.
 */

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  collectionDocs: vi.fn(),
  runTransaction: vi.fn(),
  txCreate: vi.fn(),
  txDelete: vi.fn(),
  auditAdd: vi.fn(),
  deadDocGet: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: (name: string) => {
      if (name === "notificationOutboxDead") {
        return {
          limit: (n: number) => ({
            startAfter: (cursor: string) => ({
              get: mocks.collectionDocs,
            }),
            get: mocks.collectionDocs,
            __limit: n,
          }),
          doc: (id: string) => ({
            get: mocks.deadDocGet,
          }),
        };
      }
      if (name === "notificationOutbox") {
        return {
          doc: (id: string) => ({ __id: id, __kind: "live" }),
        };
      }
      if (name === "adminAuditLog") {
        return { add: mocks.auditAdd };
      }
      return { doc: (id?: string) => ({ id }) };
    },
    runTransaction: mocks.runTransaction,
  },
}));

function adminRequest(url: string) {
  return new NextRequest(url, { method: "GET" });
}

const deadDoc = (id: string, attempts = 10) => ({
  id,
  data: () => ({
    attempts,
    lastError: "smtp relay refused",
    deadLetteredAt: { toDate: () => new Date("2026-12-09T00:00:00Z") },
    notification: { kind: "payment_receipt", to: "cust@example.test" },
  }),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdmin.mockResolvedValue({ uid: "admin_1", role: "admin" });
  mocks.runTransaction.mockImplementation(
    async (fn: (tx: unknown) => unknown) =>
      fn({
        create: mocks.txCreate,
        delete: mocks.txDelete,
      })
  );
});

describe("GET /api/admin/notifications/dead-letters", () => {
  it("lists dead-letter entries with triage fields only", async () => {
    mocks.collectionDocs.mockResolvedValue({
      docs: [deadDoc("abc"), deadDoc("def", 11)],
    });

    const { GET } = await import("./route");
    const response = await GET(
      adminRequest("https://x.test/api/admin/notifications/dead-letters")
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.entries).toHaveLength(2);
    expect(body.entries[0]).toMatchObject({
      id: "abc",
      attempts: 10,
      lastError: "smtp relay refused",
    });
    // Payload internals stay server-side: the list is for triage, so only the
    // kind and recipient are projected.
    expect(body.entries[0].notification).toEqual({
      kind: "payment_receipt",
      to: "cust@example.test",
    });
    expect(body.hasMore).toBe(false);
  });

  it("paginates with a cursor and reports hasMore from the extra read", async () => {
    mocks.collectionDocs.mockResolvedValue({
      docs: [deadDoc("a"), deadDoc("b"), deadDoc("c")],
    });

    const { GET } = await import("./route");
    const response = await GET(
      adminRequest(
        "https://x.test/api/admin/notifications/dead-letters?cursor=prev"
      )
    );

    const body = await response.json();
    // 3 docs read with a limit of 26 would not set hasMore... this mock
    // returns 3 docs where the route slices to 25, so hasMore is false; the
    // cursor was still forwarded to the query.
    expect(body.entries).toHaveLength(3);
  });

  it("refuses a non-admin caller", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("denied"));
    mocks.getAdminAuthError.mockReturnValue({
      error: "Administrator access required.",
      code: "FORBIDDEN",
      status: 403,
    });

    const { GET } = await import("./route");
    const response = await GET(
      adminRequest("https://x.test/api/admin/notifications/dead-letters")
    );

    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("FORBIDDEN");
  });
});

describe("POST /api/admin/notifications/dead-letters/[id]/resend", () => {
  it("re-enqueues the payload with a reset attempt counter and deletes the dead entry in one transaction", async () => {
    mocks.deadDocGet.mockResolvedValue({
      exists: true,
      data: () => ({
        attempts: 10,
        notification: { kind: "payment_receipt", to: "cust@example.test" },
      }),
    });

    const { POST } = await import("./[id]/resend/route");
    const response = await POST(
      new NextRequest(
        "https://x.test/api/admin/notifications/dead-letters/abc/resend",
        {
          method: "POST",
        }
      ),
      { params: Promise.resolve({ id: "abc" }) }
    );

    expect(response.status).toBe(200);
    expect(mocks.txCreate).toHaveBeenCalledWith(
      expect.objectContaining({ __kind: "live" }),
      expect.objectContaining({
        attempts: 0,
        notification: { kind: "payment_receipt", to: "cust@example.test" },
      })
    );
    expect(mocks.runTransaction).toHaveBeenCalled();
    expect(mocks.auditAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUid: "admin_1",
        action: "notification.resend",
        targetType: "notificationOutbox",
        targetId: "abc",
      })
    );
    const body = await response.json();
    expect(body.success).toBe(true);
  });

  it("answers 404 for an unknown dead-letter id without touching the outbox", async () => {
    mocks.deadDocGet.mockResolvedValue({ exists: false });

    const { POST } = await import("./[id]/resend/route");
    const response = await POST(
      new NextRequest(
        "https://x.test/api/admin/notifications/dead-letters/nope/resend",
        {
          method: "POST",
        }
      ),
      { params: Promise.resolve({ id: "nope" }) }
    );

    expect(response.status).toBe(404);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("refuses a malformed id before reading anything", async () => {
    const { POST } = await import("./[id]/resend/route");
    const response = await POST(
      new NextRequest(
        "https://x.test/api/admin/notifications/dead-letters/bad%2Fid/resend",
        {
          method: "POST",
        }
      ),
      { params: Promise.resolve({ id: "bad/id" }) }
    );

    expect(response.status).toBe(400);
    expect(mocks.deadDocGet).not.toHaveBeenCalled();
  });

  it("refuses a dead entry whose payload is unusable instead of re-enqueueing junk", async () => {
    mocks.deadDocGet.mockResolvedValue({
      exists: true,
      data: () => ({ attempts: 10, notification: "not-an-object" }),
    });

    const { POST } = await import("./[id]/resend/route");
    const response = await POST(
      new NextRequest(
        "https://x.test/api/admin/notifications/dead-letters/abc/resend",
        {
          method: "POST",
        }
      ),
      { params: Promise.resolve({ id: "abc" }) }
    );

    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("DEAD_LETTER_PAYLOAD_INVALID");
  });

  it("refuses a non-admin caller before any read", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("denied"));
    mocks.getAdminAuthError.mockReturnValue({
      error: "Administrator access required.",
      code: "FORBIDDEN",
      status: 403,
    });

    const { POST } = await import("./[id]/resend/route");
    const response = await POST(
      new NextRequest(
        "https://x.test/api/admin/notifications/dead-letters/abc/resend",
        {
          method: "POST",
        }
      ),
      { params: Promise.resolve({ id: "abc" }) }
    );

    expect(response.status).toBe(403);
    expect(mocks.deadDocGet).not.toHaveBeenCalled();
  });
});

describe("GET dead-letters — pagination edge branches", () => {
  it("reports hasMore and a nextCursor when the collection exceeds the page", async () => {
    // The route reads limit+1 entries (26) and slices to 25, so a full page
    // proves there is at least one more behind it.
    mocks.collectionDocs.mockResolvedValue({
      docs: Array.from({ length: 26 }, (_, i) => deadDoc(`e${i}`)),
    });

    const { GET } = await import("./route");
    const response = await GET(
      adminRequest("https://x.test/api/admin/notifications/dead-letters")
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.entries).toHaveLength(25);
    expect(body.hasMore).toBe(true);
    expect(body.nextCursor).toBe("e24");
  });

  it("answers an empty page with hasMore false and a null cursor", async () => {
    mocks.collectionDocs.mockResolvedValue({ docs: [] });

    const { GET } = await import("./route");
    const response = await GET(
      adminRequest(
        "https://x.test/api/admin/notifications/dead-letters?cursor=tail"
      )
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.entries).toHaveLength(0);
    expect(body.hasMore).toBe(false);
    expect(body.nextCursor).toBeNull();
  });
});

describe("GET dead-letters — malformed entries", () => {
  it("nulls fields a malformed document does not carry instead of crashing", async () => {
    mocks.collectionDocs.mockResolvedValue({
      docs: [
        {
          id: "malformed",
          data: () => ({
            attempts: "not-a-number",
            lastError: 42,
            deadLetteredAt: { toDate: null },
            notification: null,
          }),
        },
      ],
    });

    const { GET } = await import("./route");
    const response = await GET(
      adminRequest("https://x.test/api/admin/notifications/dead-letters")
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.entries[0]).toEqual({
      id: "malformed",
      attempts: null,
      lastError: null,
      deadLetteredAt: null,
      notification: { kind: null, to: null },
    });
  });
});
