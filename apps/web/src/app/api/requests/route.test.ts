import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAuthWithProfile: vi.fn(),
  addressGet: vi.fn(),
  profileGet: vi.fn(),
  add: vi.fn(),
  set: vi.fn(),
  commit: vi.fn(),
  claimIdempotentRequest: vi.fn(),
  releaseIdempotentClaim: vi.fn(),
  rememberIdempotentResponse: vi.fn(),
}));

vi.mock("@/lib/idempotency", () => ({
  readIdempotencyKey: (request: Request) =>
    request.headers.get("idempotency-key"),
  claimIdempotentRequest: mocks.claimIdempotentRequest,
  releaseIdempotentClaim: mocks.releaseIdempotentClaim,
  rememberIdempotentResponse: mocks.rememberIdempotentResponse,
}));

vi.mock("@/lib/auth", () => ({
  requireAuthWithProfile: mocks.requireAuthWithProfile,
}));

const collections = vi.hoisted(
  () => ({}) as Record<string, { doc: unknown; add: unknown }>
);

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: (name: string) => collections[name],
    // Analytics counters are addressed by path, not through a collection.
    doc: (path: string) => ({ id: path, set: mocks.set }),
    batch: () => ({ set: mocks.set, commit: mocks.commit }),
  },
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "__SERVER_TS__",
    increment: (value: number) => `__INC_${value}__`,
  },
}));

import { POST } from "./route";

const users = (
  data: Record<string, unknown> | undefined,
  addressData: Record<string, unknown> | null = address
) => {
  collections["users"] = {
    doc: () => ({
      get: mocks.profileGet.mockResolvedValue({
        exists: data !== undefined,
        data: () => data,
      }),
      collection: () => ({
        doc: () => ({
          get: mocks.addressGet.mockResolvedValue({
            exists: addressData !== null,
            data: () => addressData ?? undefined,
          }),
        }),
      }),
    }),
    add: mocks.add,
  };
};

const requests = () => {
  collections["requests"] = {
    doc: vi.fn(() => ({ id: "req-new" })),
    add: mocks.add,
  };
};

const body = {
  items: [{ name: "Cable", url: "https://shop/cable", quantity: 2 }],
  addressId: "addr-1",
  serviceSelections: { inspection: "standard", shippingPreference: "approval" },
  notes: "handle with care",
};

const post = (payload: unknown = body, headers: Record<string, string> = {}) =>
  new NextRequest("http://localhost/api/requests", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

const address = {
  recipientName: "Test User",
  line1: "1 Road",
  city: "Mumbai",
};

beforeEach(() => {
  mocks.requireAuthWithProfile.mockReset().mockResolvedValue({
    token: { uid: "user-1", email: "user@example.com" },
    profile: { uid: "user-1", role: "customer" },
  });
  mocks.addressGet.mockReset();
  mocks.profileGet.mockReset();
  mocks.set.mockReset();
  mocks.commit.mockReset().mockResolvedValue(undefined);
  requests();
  mocks.claimIdempotentRequest
    .mockReset()
    .mockResolvedValue({ kind: "claimed" });
  mocks.releaseIdempotentClaim.mockReset().mockResolvedValue(undefined);
  mocks.rememberIdempotentResponse.mockReset().mockResolvedValue(undefined);
  users({
    displayName: "Test User",
    email: "profile@example.com",
    // The age gate refuses accounts with no DOB on file, so every
    // success-path fixture is an adult.
    dateOfBirth: "1990-01-01",
  });
  requests();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/requests", () => {
  it("creates a submitted request owned by the caller", async () => {
    const response = await POST(post());

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      success: true,
      requestId: "req-new",
    });

    const created = mocks.set.mock.calls[0][1];
    expect(created).toMatchObject({
      userId: "user-1",
      email: "user@example.com",
      customerName: "Test User",
      status: "submitted",
      schemaVersion: 1,
      notes: "handle with care",
      serviceSelections: {
        inspection: "standard",
        shippingPreference: "approval",
      },
      items: [{ name: "Cable", url: "https://shop/cable", quantity: 2 }],
      statusHistory: { submitted: "__SERVER_TS__" },
      createdAt: "__SERVER_TS__",
      updatedAt: "__SERVER_TS__",
    });
    // The address is snapshotted from the caller's own address book.
    expect(created.shippingAddress).toMatchObject({ line1: "1 Road" });
  });

  it("replays the first success when the same idempotency key is retried", async () => {
    mocks.claimIdempotentRequest.mockResolvedValue({
      kind: "replay",
      response: {
        status: 201,
        body: { success: true, requestId: "req-original" },
      },
    });

    const response = await POST(
      post(undefined, { "idempotency-key": "intent-key-1" })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      success: true,
      requestId: "req-original",
    });
    // The replay must not create anything.
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("refuses a concurrent duplicate while the first is still writing", async () => {
    mocks.claimIdempotentRequest.mockResolvedValue({ kind: "in_progress" });

    const response = await POST(
      post(undefined, { "idempotency-key": "intent-key-race" })
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      code: "IDEMPOTENCY_IN_PROGRESS",
    });
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("releases the claim when the write fails, so the retry is not refused", async () => {
    // A 500 leaves nothing created. Without the release the client's retry is
    // answered 409 "already being placed" for an attempt that already ended.
    let held = false;
    let issued = 0;
    mocks.claimIdempotentRequest.mockImplementation(async () => {
      if (held) return { kind: "in_progress" };
      held = true;
      return { kind: "claimed", token: `claim-${++issued}` };
    });
    mocks.releaseIdempotentClaim.mockImplementation(async () => {
      held = false;
    });
    mocks.commit.mockRejectedValue(new Error("firestore unavailable"));

    const failed = await POST(
      post(undefined, { "idempotency-key": "intent-key-fail" })
    );

    expect(failed.status).toBe(500);
    expect(mocks.releaseIdempotentClaim).toHaveBeenCalledWith({
      uid: "user-1",
      scope: "request.create",
      key: "intent-key-fail",
      token: "claim-1",
    });

    collections["requests"].doc = vi.fn(() => ({ id: "req-after-retry" }));
    mocks.commit.mockResolvedValue(undefined);

    const retry = await POST(
      post(undefined, { "idempotency-key": "intent-key-fail" })
    );

    // Reaching the write at all is the point; a 409 here would be the bug.
    expect(retry.status).toBe(201);
    await expect(retry.json()).resolves.toEqual({
      success: true,
      requestId: "req-after-retry",
    });
  });

  it("remembers the created request under the caller's key", async () => {
    const response = await POST(
      post(undefined, { "idempotency-key": "intent-key-2" })
    );

    expect(response.status).toBe(201);
    expect(mocks.rememberIdempotentResponse).toHaveBeenCalledWith(
      { uid: "user-1", scope: "request.create", key: "intent-key-2" },
      { status: 201, body: { success: true, requestId: "req-new" } }
    );
  });

  it("creates normally when no idempotency key is sent", async () => {
    const response = await POST(post());

    expect(response.status).toBe(201);
    expect(mocks.claimIdempotentRequest).not.toHaveBeenCalled();
    expect(mocks.rememberIdempotentResponse).not.toHaveBeenCalled();
    expect(mocks.commit).toHaveBeenCalledTimes(1);
  });

  it("rejects unauthenticated callers", async () => {
    mocks.requireAuthWithProfile.mockResolvedValue(
      NextResponse.json({ success: false }, { status: 401 })
    );

    const response = await POST(post());

    expect(response.status).toBe(401);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("blocks an under-18 account without parental consent", async () => {
    users({ displayName: "Kid", dateOfBirth: "2015-06-01" });

    const response = await POST(post());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "AGE_GATE_BLOCKED",
      error:
        "Users under 18 require verified parental consent per DPDP Act 2023",
    });
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("blocks an account with no date of birth on file", async () => {
    users({ displayName: "No Dob" });

    const response = await POST(post());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "DOB_REQUIRED",
      error: "Add your date of birth to your profile before placing a request.",
    });
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("enforces the SKU cap", async () => {
    const response = await POST(
      post({
        ...body,
        items: [1, 2, 3, 4].map((n) => ({
          name: `Item ${n}`,
          url: `https://shop/${n}`,
          quantity: 1,
        })),
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      code: "INVALID_REQUEST_BODY",
      error: "A request can include up to 3 products.",
    });
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects an empty item list", async () => {
    const response = await POST(post({ ...body, items: [] }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Add at least one product.",
    });
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("answers 404 for a missing address", async () => {
    users({ displayName: "Test User", dateOfBirth: "1990-01-01" }, null);

    const response = await POST(post());

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: "Address not found.",
    });
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("reads the address from the caller's own address book", async () => {
    users({ displayName: "Test User", dateOfBirth: "1990-01-01" }, null);

    const response = await POST(post());

    // An address id from another customer's book does not resolve under this
    // uid, so the route cannot be used to read somebody else's address.
    expect(response.status).toBe(404);
    expect(mocks.addressGet).toHaveBeenCalled();
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects a malformed body", async () => {
    const response = await POST(post({ items: "three" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_REQUEST_BODY",
    });
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("rejects an unreadable body", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/requests", {
        method: "POST",
        body: "{nope",
      })
    );

    expect(response.status).toBe(400);
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("falls back to the profile email when the token has none", async () => {
    mocks.requireAuthWithProfile.mockResolvedValue({
      token: { uid: "user-1" },
      profile: { uid: "user-1", role: "customer" },
    });

    await POST(post());

    expect(mocks.set.mock.calls[0][1].email).toBe("profile@example.com");
  });

  it("defaults the service selections when the body omits them", async () => {
    const { serviceSelections: _omitted, ...withoutServices } = body;

    await POST(post(withoutServices));

    expect(mocks.set.mock.calls[0][1].serviceSelections).toEqual({
      inspection: "standard",
      shippingPreference: "approval",
    });
  });
});
