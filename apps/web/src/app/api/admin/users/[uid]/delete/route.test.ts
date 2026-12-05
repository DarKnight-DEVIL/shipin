// @vitest-environment node

/**
 * `POST /api/admin/users/[uid]/delete` — removing a throwaway account.
 *
 * This is the only route in the console that destroys an account, so the tests are
 * about the refusals first: yourself, another administrator, the wrong typed address,
 * and any account with orders or money behind it. The success case is checked for
 * ordering as well — Firestore must be clean before Auth is touched, or a failure
 * leaves a login with no profile and nothing to trace it by.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  getUser: vi.fn(),
  deleteUser: vi.fn(),
  profileGet: vi.fn(),
  /** Any non-profile document lookup: the wallet check. */
  docGet: vi.fn(),
  listCollections: vi.fn(),
  batchDelete: vi.fn(),
  batchCommit: vi.fn(),
  recordAdminAudit: vi.fn(),
  /** Every collection the route queries, so a test can decide what exists. */
  queryResults: new Map<string, unknown[]>(),
  /** Every `where()` the route issues, so chunk sizes can be asserted. */
  whereCalls: [] as Array<{ collection: string; args: unknown[] }>,
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));

vi.mock("@/lib/firebaseAdmin", () => {
  /*
   * Each `collection()` call carries its own conditions, the way a real Query
   * does: the route asks supportMessages for one chunk of ticket ids at a time,
   * and the fake has to answer for that chunk rather than for the whole fixture.
   */
  const snapshotOf = (name: string, conditions: unknown[][]) => {
    let docs = mocks.queryResults.get(name) ?? [];

    for (const args of conditions) {
      if (args[0] === "ticketId" && args[1] === "in") {
        const ticketIds = args[2] as string[];
        docs = docs.filter((doc) =>
          ticketIds.includes(String((doc as { ticketId?: string }).ticketId))
        );
      }
    }

    return { empty: docs.length === 0, size: docs.length, docs };
  };

  const collection = (name: string) => {
    const conditions: unknown[][] = [];

    return {
      doc: () => ({
        // `users/{uid}` is the profile; every other document lookup is a wallet that,
        // in these tests, does not exist unless a test says otherwise.
        get: name === "users" ? mocks.profileGet : mocks.docGet,
        listCollections: mocks.listCollections,
      }),
      where: (...args: unknown[]) => {
        conditions.push(args);
        mocks.whereCalls.push({ collection: name, args });

        return {
          limit: () => ({ get: async () => snapshotOf(name, conditions) }),
          get: async () => snapshotOf(name, conditions),
        };
      },
    };
  };

  return {
    adminAuth: { getUser: mocks.getUser, deleteUser: mocks.deleteUser },
    adminDb: {
      collection,
      batch: () => ({
        delete: mocks.batchDelete,
        commit: mocks.batchCommit,
      }),
    },
  };
});

vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: mocks.recordAdminAudit,
}));

import { POST } from "./route";

const context = (uid = "user-1") => ({ params: Promise.resolve({ uid }) });

const request = (
  body: unknown = {
    reason: "throwaway checkout test",
    confirmEmail: "customer@example.com",
  }
) =>
  new NextRequest("http://localhost/api/admin/users/user-1/delete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** The profile document the route reads for the role, and deletes later. */
function profileFor(role: string | undefined) {
  mocks.profileGet.mockResolvedValue({
    exists: role !== undefined,
    ref: { id: "user-1" },
    data: () => ({ role }),
  });
}

beforeEach(() => {
  mocks.requireAdmin.mockReset().mockResolvedValue({
    uid: "admin-1",
    email: "admin@example.com",
  });
  mocks.getAdminAuthError.mockReset().mockReturnValue(null);
  mocks.getUser.mockReset().mockResolvedValue({
    uid: "user-1",
    email: "customer@example.com",
    emailVerified: true,
    customClaims: {},
  });
  mocks.deleteUser.mockReset().mockResolvedValue(undefined);
  mocks.docGet.mockReset().mockResolvedValue({ exists: false });
  mocks.listCollections.mockReset().mockResolvedValue([]);
  mocks.batchDelete.mockReset();
  mocks.batchCommit.mockReset().mockResolvedValue(undefined);
  mocks.recordAdminAudit.mockReset().mockResolvedValue(undefined);
  mocks.queryResults.clear();
  mocks.whereCalls.length = 0;
  profileFor("customer");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/admin/users/[uid]/delete", () => {
  it("refuses to delete the account the admin is signed in with", async () => {
    const response = await POST(request(), context("admin-1"));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "CANNOT_DELETE_SELF",
    });
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it("refuses to delete another administrator", async () => {
    profileFor("admin");

    const response = await POST(request(), context());

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "TARGET_IS_ADMIN" });
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it("refuses an admin whose role lives only in the custom claims", async () => {
    profileFor(undefined);
    mocks.getUser.mockResolvedValue({
      uid: "user-1",
      email: "customer@example.com",
      customClaims: { admin: true },
    });

    const response = await POST(request(), context());

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "TARGET_IS_ADMIN" });
  });

  it("refuses when the typed address is not the account's address", async () => {
    const response = await POST(
      request({
        reason: "throwaway checkout test",
        confirmEmail: "someone@else.test",
      }),
      context()
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "EMAIL_CONFIRMATION_MISMATCH",
    });
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    expect(mocks.recordAdminAudit).not.toHaveBeenCalled();
  });

  it("compares the typed address case-insensitively", async () => {
    const response = await POST(
      request({
        reason: "throwaway checkout test",
        confirmEmail: "CUSTOMER@EXAMPLE.COM",
      }),
      context()
    );

    expect(response.status).toBe(200);
    expect(mocks.deleteUser).toHaveBeenCalledWith("user-1");
  });

  it("requires a reason", async () => {
    const response = await POST(
      request({ reason: "x", confirmEmail: "customer@example.com" }),
      context()
    );

    expect(response.status).toBe(400);
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it("refuses an account with orders, naming what blocked it", async () => {
    mocks.queryResults.set("requests", [{ ref: { id: "req-1" } }]);

    const response = await POST(request(), context());

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe("ACCOUNT_HAS_HISTORY");
    expect(body.blockedBy).toContain("orders");
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    expect(mocks.batchCommit).not.toHaveBeenCalled();
  });

  it("refuses an account that only ever held wallet history", async () => {
    mocks.queryResults.set("walletTransactions", [{ ref: { id: "txn-1" } }]);

    const response = await POST(request(), context());

    expect(response.status).toBe(409);
    expect((await response.json()).blockedBy).toContain("wallet history");
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it("deletes Firestore records before the Auth user, then audits both", async () => {
    const order: string[] = [];
    mocks.batchCommit.mockImplementation(
      async () => void order.push("firestore")
    );
    mocks.deleteUser.mockImplementation(async () => void order.push("auth"));
    mocks.recordAdminAudit.mockImplementation(
      async () => void order.push("audit")
    );

    const response = await POST(request(), context());

    expect(response.status).toBe(200);
    expect(order).toEqual(["firestore", "auth", "audit"]);
    expect(await response.json()).toMatchObject({
      success: true,
      uid: "user-1",
      email: "customer@example.com",
    });
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.account.delete",
        targetId: "user-1",
        actorUid: "admin-1",
        detail: expect.objectContaining({
          reason: "throwaway checkout test",
          email: "customer@example.com",
        }),
      })
    );
  });

  it("leaves the Auth user alone when Firestore cleanup fails", async () => {
    mocks.batchCommit.mockRejectedValue(new Error("firestore down"));

    // `withErrorHandler` turns the throw into a 500 rather than letting it escape.
    const response = await POST(request(), context());

    expect(response.status).toBe(500);

    // A half-deleted account is recoverable; an orphaned login is not.
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    expect(mocks.recordAdminAudit).not.toHaveBeenCalled();
  });

  it("returns 404 for an account that does not exist", async () => {
    mocks.getUser.mockRejectedValue(
      Object.assign(new Error("no user"), { code: "auth/user-not-found" })
    );

    const response = await POST(request(), context());

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "USER_NOT_FOUND" });
  });

  it("refuses an empty id rather than treating it as a wildcard", async () => {
    const response = await POST(request(), context(""));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "User ID is required.",
    });
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it("removes the account's subcollections and counts them per name", async () => {
    const nestedRef = { id: "address-1" };
    mocks.listCollections.mockResolvedValue([
      {
        id: "addresses",
        get: async () => ({ size: 1, docs: [{ ref: nestedRef }] }),
      },
    ]);

    const response = await POST(request(), context());
    const body = await response.json();

    expect(response.status).toBe(200);
    // A subcollection left behind is a profile's data without its owner.
    expect(mocks.batchDelete).toHaveBeenCalledWith(nestedRef);
    expect(body.removed["users/user-1/addresses"]).toBe(1);
  });

  it("rethrows a store failure it cannot explain", async () => {
    mocks.getUser.mockRejectedValue(new Error("auth unavailable"));

    const response = await POST(request(), context());

    // Not swallowed into a 404: a broken store must not read as "no such account".
    expect(response.status).toBe(500);
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it("maps an auth refusal the admin guard understands", async () => {
    mocks.getUser.mockRejectedValue(new Error("blocked"));
    mocks.getAdminAuthError.mockReturnValue({
      status: 401,
      error: "App verification failed.",
    });

    const response = await POST(request(), context());

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: "App verification failed.",
    });
  });

  it("deletes the support messages that belong to the account's tickets", async () => {
    mocks.queryResults.set("supportTickets", [
      { id: "ticket-1", ref: { id: "ticket-1" } },
    ]);
    mocks.queryResults.set("supportMessages", [
      // A message names the ticket it belongs to; the route's `in` filter reads
      // that field, so a fixture without it is not a message.
      { ticketId: "ticket-1", ref: { id: "message-1" } },
    ]);

    const response = await POST(request(), context());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.batchDelete).toHaveBeenCalledWith({ id: "message-1" });
    expect(body.removed.supportMessages).toBe(1);
  });

  it("reads support messages a chunk at a time and deletes every one", async () => {
    const ticketCount = 31;

    mocks.queryResults.set(
      "supportTickets",
      Array.from({ length: ticketCount }, (_, index) => ({
        id: `ticket-${index + 1}`,
        ref: { id: `ticket-${index + 1}` },
      }))
    );
    mocks.queryResults.set(
      "supportMessages",
      Array.from({ length: ticketCount }, (_, index) => ({
        ticketId: `ticket-${index + 1}`,
        ref: { id: `message-${index + 1}` },
      }))
    );

    const response = await POST(request(), context());
    const body = await response.json();

    expect(response.status).toBe(200);

    // Two round trips for 31 tickets, not 31: the count must not grow with the
    // number of threads the account opened.
    const messageQueries = mocks.whereCalls.filter(
      (call) => call.collection === "supportMessages"
    );
    expect(
      messageQueries.map((call) => (call.args[2] as string[]).length)
    ).toEqual([30, 1]);
    expect(
      messageQueries.every(
        (call) => call.args[0] === "ticketId" && call.args[1] === "in"
      )
    ).toBe(true);

    // Every message is queued, including those from the remainder chunk: a
    // cascade that dropped it would leave customer words behind after the
    // ticket they belong to was deleted.
    const deletedIds = mocks.batchDelete.mock.calls
      .map(([ref]) => (ref as { id?: string } | undefined)?.id)
      .filter((id): id is string => typeof id === "string");

    expect(deletedIds.filter((id) => id.startsWith("message-"))).toHaveLength(
      ticketCount
    );
    expect(body.removed.supportMessages).toBe(ticketCount);
  });

  it("deletes the profile and the account's own documents, and reports counts", async () => {
    mocks.queryResults.set("notifications", [{ ref: { id: "n1" } }]);

    const response = await POST(request(), context());
    const body = await response.json();

    expect(body.removed).toMatchObject({
      users: 1,
      notifications: 1,
    });
    // One notification, one profile, one server-only MFA record.
    expect(mocks.batchDelete).toHaveBeenCalledTimes(3);
    expect(body.removed.userSecrets).toBe(1);
  });

  it("never queries a top-level addresses collection, which is always empty", async () => {
    await POST(request(), context());

    /*
     * Addresses are written to `users/{uid}/addresses` and reach this route
     * through listCollections(). A `where("userId", ...)` against a top-level
     * `addresses` collection scans nothing in production, so it must not come
     * back: it costs a round trip per delete and its count reads 0 forever.
     */
    expect(mocks.whereCalls.map((call) => call.collection)).not.toContain(
      "addresses"
    );
  });
});
