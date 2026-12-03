/**
 * Ownership rules for `inspection/<requestId>/<file>` keys.
 *
 * The routes used to accept any signed-in account: a leaked key could be
 * exchanged for a signed URL by anyone with a session, and uploads were
 * authorised on the profile's role alone.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { authorizeInspectionAccess, parseInspectionKey } from "./r2Access";

const mocks = vi.hoisted(() => ({ collection: vi.fn(), getAll: vi.fn() }));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: { collection: mocks.collection, getAll: mocks.getAll },
}));

const snap = (data: Record<string, unknown> | undefined) => ({
  exists: data !== undefined,
  data: () => data,
});

/** `requests/{id}` and `users/{uid}` answer with the given documents. */
function firestore(
  requests: Record<string, unknown> | undefined,
  users?: Record<string, unknown>
) {
  mocks.collection.mockImplementation(() => ({ doc: () => ({}) }));
  mocks.getAll.mockResolvedValue([snap(requests), snap(users)]);
}

beforeEach(() => {
  mocks.collection.mockReset();
  mocks.getAll.mockReset();
});

describe("parseInspectionKey", () => {
  it("extracts the request id from a well-formed key", () => {
    expect(parseInspectionKey("inspection/req-1/uuid-1.jpg")).toBe("req-1");
  });

  it("rejects keys without a request segment or a file", () => {
    expect(parseInspectionKey("inspection/box.jpg")).toBeNull();
    expect(parseInspectionKey("inspection/req-1/")).toBeNull();
    expect(parseInspectionKey("invoices/req-1/a.pdf")).toBeNull();
    expect(parseInspectionKey("inspection/req-1/nested/a.jpg")).toBeNull();
  });
});

describe("authorizeInspectionAccess", () => {
  it("allows the customer who owns the request", async () => {
    firestore({ userId: "user-1" });

    await expect(authorizeInspectionAccess("user-1", "req-1")).resolves.toBe(
      "owner"
    );
  });

  it("marks an admin's access as staff, so the route can demand MFA", async () => {
    firestore({ userId: "user-1" }, { role: "admin" });

    await expect(authorizeInspectionAccess("staff-1", "req-1")).resolves.toBe(
      "staff"
    );
  });

  it("answers the same for a stranger and a missing request, so ids cannot be probed", async () => {
    firestore({ userId: "user-1" }, { role: "customer" });
    const stranger = await authorizeInspectionAccess("user-2", "req-1");

    firestore(undefined, { role: "customer" });
    const missing = await authorizeInspectionAccess("user-2", "req-9");

    expect(stranger).toBeNull();
    expect(missing).toBeNull();
  });

  it("denies a caller with no profile document", async () => {
    firestore({ userId: "user-1" }, undefined);

    await expect(
      authorizeInspectionAccess("ghost", "req-1")
    ).resolves.toBeNull();
  });
});
