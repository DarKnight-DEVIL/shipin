/**
 * Tests for GET /api/admin/requests/[requestId]/staff-attribution.
 *
 * The endpoint exists so the admin SupportPanel can keep showing which
 * operator handled each refund after the operator's email was stripped from
 * the customer-readable request document (migration 008). The tests pin:
 * the admin gate, the uid collection from both record shapes, the resolution
 * through users/{uid}, the no-leak guarantees (unknown or deleted operator →
 * no email), and that a customer-shaped caller is refused.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  collection: vi.fn(),
  getAll: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: { collection: mocks.collection, getAll: mocks.getAll },
}));

import { GET } from "./route";

type RequestDoc = Record<string, unknown> | undefined;

function firestoreWith(requestDoc: RequestDoc, users: Record<string, string>) {
  const userDocs = new Map(
    Object.entries(users).map(([uid, email]) => [
      uid,
      { exists: true, data: () => ({ email }) },
    ])
  );

  mocks.collection.mockImplementation((name: string) => ({
    doc: (id: string) => ({
      id,
      get: async () => {
        if (name === "requests") {
          return {
            exists: requestDoc !== undefined,
            data: () => requestDoc,
          };
        }
        // users/{uid}
        return userDocs.get(id) ?? { exists: false, data: () => undefined };
      },
    }),
  }));

  /*
   * `getAll` receives the document references the route built and answers from
   * the same fixture, carrying `id` the way a real DocumentSnapshot does.
   */
  mocks.getAll.mockImplementation(async (...refs: Array<{ id: string }>) =>
    refs.map((ref) => ({
      id: ref.id,
      ...(userDocs.get(ref.id) ?? { exists: false, data: () => undefined }),
    }))
  );
}

const getRequest = (requestId = "req-1") =>
  new NextRequest(
    `https://shipin.test/api/admin/requests/${requestId}/staff-attribution`
  );

const context = (requestId = "req-1") => ({
  params: Promise.resolve({ requestId }),
});

beforeEach(() => {
  mocks.requireAdmin.mockReset().mockResolvedValue({
    uid: "admin-1",
    email: "operator@shipin.test",
    mfaVerified: true,
  });
  mocks.getAdminAuthError.mockReset();
  mocks.getAll.mockReset();
});

describe("GET /api/admin/requests/[requestId]/staff-attribution", () => {
  it("resolves the operator email for the offer and each refund entry", async () => {
    firestoreWith(
      {
        partialRefundOffer: { id: "offer-1", createdBy: "admin-1" },
        partialRefunds: [
          { id: "refund-1", createdBy: "admin-1" },
          { id: "refund-2", createdBy: "admin-2" },
        ],
      },
      {
        "admin-1": "operator@shipin.test",
        "admin-2": "second@shipin.test",
      }
    );

    const response = await GET(getRequest(), context());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      emails: {
        "admin-1": "operator@shipin.test",
        "admin-2": "second@shipin.test",
      },
    });
  });

  it("reads every operator in one batched call", async () => {
    firestoreWith(
      {
        partialRefundOffer: { createdBy: "admin-1" },
        partialRefunds: [
          { id: "refund-1", createdBy: "admin-1" },
          { id: "refund-2", createdBy: "admin-2" },
        ],
      },
      {
        "admin-1": "operator@shipin.test",
        "admin-2": "second@shipin.test",
      }
    );

    await GET(getRequest(), context());

    // One getAll for both distinct operators, not one read each: the round trip
    // count must not grow with the number of operators a request names.
    expect(mocks.getAll).toHaveBeenCalledTimes(1);
    const refs = mocks.getAll.mock.calls[0] as Array<{ id: string }>;
    expect(refs.map((ref) => ref.id).sort()).toEqual(["admin-1", "admin-2"]);
  });

  it("omits an operator whose account no longer exists", async () => {
    firestoreWith(
      { partialRefunds: [{ id: "refund-1", createdBy: "admin-gone" }] },
      {}
    );

    const response = await GET(getRequest(), context());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      emails: { "admin-gone": null },
    });
  });

  it("returns an empty map for a request with no refund records", async () => {
    firestoreWith({ status: "purchased" }, {});

    const response = await GET(getRequest(), context());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      emails: {},
    });
  });

  it("404s for an unknown request", async () => {
    firestoreWith(undefined, {});

    const response = await GET(
      getRequest("req-missing"),
      context("req-missing")
    );

    expect(response.status).toBe(404);
  });

  it("400s for a malformed request id", async () => {
    firestoreWith(undefined, {});

    const response = await GET(getRequest("../etc"), context("../etc"));

    expect(response.status).toBe(400);
  });

  it("refuses a customer-shaped caller with the admin gate's answer", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("ADMIN_ACCESS_REQUIRED"));
    mocks.getAdminAuthError.mockReturnValue({
      error: "Admin access required.",
      status: 403,
    });

    const response = await GET(getRequest(), context());

    expect(response.status).toBe(403);
    // The request document is never read for an unauthorized caller.
    expect(mocks.collection).not.toHaveBeenCalled();
  });
});
