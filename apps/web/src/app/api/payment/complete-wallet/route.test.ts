/**
 * Integration test for POST /api/payment/complete-wallet.
 *
 * Exercises the full route handler (auth → body validation → service
 * delegation → response shape) with the wallet payment service and
 * auth layer mocked, so no Firebase credentials are needed.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/auth", () => ({
  requireAuthWithProfile: vi.fn(),
}));

vi.mock("@/utils/errors", () => ({
  withErrorHandler: (handler: unknown) => handler,
}));

const idem = vi.hoisted(() => ({
  readKey: vi.fn(),
  claim: vi.fn(),
  release: vi.fn(),
  remember: vi.fn(),
}));

// The route imports the server store, which pulls in firebase-admin; stub it so
// these tests stay about the replay behaviour.
vi.mock("@/lib/idempotency", () => ({
  readIdempotencyKey: idem.readKey,
  claimIdempotentRequest: idem.claim,
  releaseIdempotentClaim: idem.release,
  rememberIdempotentResponse: idem.remember,
}));

vi.mock("@/features/wallet/services/walletPayment", () => ({
  processWalletPayment: vi.fn(),
  walletPaymentErrorResponse: (error: unknown) =>
    error instanceof Error
      ? { code: error.message, message: error.message, status: 400 }
      : null,
}));

import { requireAuthWithProfile } from "@/lib/auth";
import { processWalletPayment } from "@/features/wallet/services/walletPayment";
import { POST } from "./route";

const mockRequireAuth = vi.mocked(requireAuthWithProfile);
const mockProcess = vi.mocked(processWalletPayment);

function makeRequest(body: unknown): NextRequest {
  return {
    json: async () => body,
    headers: new Map(),
  } as unknown as NextRequest;
}

const AUTH = {
  token: { uid: "user-1" },
  profile: { uid: "user-1", role: "customer" },
} as const;

describe("POST /api/payment/complete-wallet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    idem.readKey.mockReturnValue(null);
    idem.claim.mockResolvedValue({ kind: "claimed" });
    idem.release.mockResolvedValue(undefined);
    idem.remember.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns 401 when unauthenticated", async () => {
    mockRequireAuth.mockResolvedValue(
      NextResponse.json(
        {
          success: false,
          error: "Authentication required.",
          code: "AUTHENTICATION_REQUIRED",
        },
        { status: 401 }
      ) as never
    );
    const res = (await POST(
      makeRequest({ requestId: "r1", amount: 10 })
    )) as Response;
    expect(res.status).toBe(401);
  });

  it("returns 400 when requestId is empty", async () => {
    mockRequireAuth.mockResolvedValue(AUTH as never);
    const res = (await POST(
      makeRequest({ requestId: "", amount: -5 })
    )) as Response;
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toBeTruthy();
    expect(mockProcess).not.toHaveBeenCalled();
  });

  it("ignores an amount in the body instead of charging it", async () => {
    // The field used to be the price. A caller that still sends `amount: 1` for
    // a $500 request must be charged the quote, so the route passes no amount
    // to the service at all.
    mockRequireAuth.mockResolvedValue(AUTH as never);
    mockProcess.mockResolvedValue({ success: true, transactionId: "txn-1" });

    const res = (await POST(
      makeRequest({ requestId: "r1", amount: 1 })
    )) as Response;

    expect(res.status).toBe(200);
    expect(mockProcess).toHaveBeenCalledWith("r1", "user-1");
  });

  it("delegates to the wallet service with the authenticated uid", async () => {
    mockRequireAuth.mockResolvedValue(AUTH as never);
    mockProcess.mockResolvedValue({ success: true, transactionId: "txn-1" });

    const res = (await POST(
      makeRequest({ requestId: "r1", amount: 10.5 })
    )) as Response;
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, transactionId: "txn-1" });
    expect(mockProcess).toHaveBeenCalledWith("r1", "user-1");
  });

  it("rejects a body without a usable requestId", async () => {
    mockRequireAuth.mockResolvedValue(AUTH as never);

    for (const body of [{ requestId: 42 }, { requestId: "" }, {}]) {
      const res = (await POST(makeRequest(body))) as Response;

      expect(res.status, JSON.stringify(body)).toBe(400);
      await expect(res.json()).resolves.toMatchObject({
        error: "A valid request ID is required.",
      });
    }

    expect(mockProcess).not.toHaveBeenCalled();
  });

  it("returns 500 for an unrecognised service failure", async () => {
    mockRequireAuth.mockResolvedValue(AUTH as never);
    mockProcess.mockRejectedValue("unexpected");

    const res = (await POST(
      makeRequest({ requestId: "r1", amount: 10 })
    )) as Response;

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({ success: false });
  });

  it("replays a stored result instead of charging again", async () => {
    mockRequireAuth.mockResolvedValue(AUTH as never);
    idem.readKey.mockReturnValue("key-1");
    idem.claim.mockResolvedValue({
      kind: "replay",
      response: {
        status: 200,
        body: { success: true, transactionId: "txn-first" },
      },
    });

    const res = (await POST(
      makeRequest({ requestId: "r1", amount: 10.5 })
    )) as Response;

    // A dropped response, then a retry: the customer must see the original
    // success, and the wallet must not be debited twice.
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      success: true,
      transactionId: "txn-first",
    });
    expect(mockProcess).not.toHaveBeenCalled();
    expect(idem.claim).toHaveBeenCalledWith({
      uid: "user-1",
      scope: "wallet.complete",
      key: "key-1",
    });
  });

  it("refuses a concurrent duplicate instead of letting it reach the service", async () => {
    // The race this replaced: both duplicates read no record, both called
    // `processWalletPayment`, and the loser was answered ALREADY_PAID — a
    // successful payment reported to the customer as a failure. Losing the
    // claim has to answer 409 *without* touching the wallet service, so there
    // is no second attempt to misclassify.
    mockRequireAuth.mockResolvedValue(AUTH as never);
    idem.readKey.mockReturnValue("key-race");
    idem.claim.mockResolvedValue({ kind: "in_progress" });

    const res = (await POST(
      makeRequest({ requestId: "r1", amount: 10.5 })
    )) as Response;

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      success: false,
      error: "This payment is already being completed. Retry shortly.",
      code: "IDEMPOTENCY_IN_PROGRESS",
    });
    expect(res.headers.get("Retry-After")).toBe("1");
    expect(mockProcess).not.toHaveBeenCalled();
    expect(idem.remember).not.toHaveBeenCalled();
    // The loser never held the claim, so it must not release the winner's.
    expect(idem.release).not.toHaveBeenCalled();
  });

  it("releases the claim on failure so a retry is told the real reason", async () => {
    // The lease outlives a fast rejection: without the release, a customer who
    // is told INSUFFICIENT_BALANCE and immediately retries gets a 409 for an
    // attempt that already ended. `held` stands in for the shared store so the
    // second call's claim result is a consequence of the release, not a mock
    // that always says yes.
    mockRequireAuth.mockResolvedValue(AUTH as never);
    idem.readKey.mockReturnValue("key-fail");

    let held = false;
    let issued = 0;
    idem.claim.mockImplementation(async () => {
      if (held) return { kind: "in_progress" };
      held = true;
      return { kind: "claimed", token: `claim-${++issued}` };
    });
    idem.release.mockImplementation(async () => {
      held = false;
    });
    mockProcess.mockRejectedValue(new Error("INSUFFICIENT_BALANCE"));

    const first = (await POST(
      makeRequest({ requestId: "r1" })
    )) as Response;

    expect(first.status).toBe(400);
    await expect(first.json()).resolves.toMatchObject({
      code: "INSUFFICIENT_BALANCE",
    });
    expect(idem.release).toHaveBeenCalledWith({
      uid: "user-1",
      scope: "wallet.complete",
      key: "key-fail",
      token: "claim-1",
    });

    const retry = (await POST(
      makeRequest({ requestId: "r1" })
    )) as Response;

    // Reaching the service at all is the point: a 409 here would be the bug.
    expect(retry.status).toBe(400);
    await expect(retry.json()).resolves.toMatchObject({
      code: "INSUFFICIENT_BALANCE",
    });
    expect(mockProcess).toHaveBeenCalledTimes(2);
  });

  it("records the result so the next retry can replay it", async () => {
    mockRequireAuth.mockResolvedValue(AUTH as never);
    mockProcess.mockResolvedValue({ success: true, transactionId: "txn-1" });
    idem.readKey.mockReturnValue("key-2");

    const res = (await POST(
      makeRequest({ requestId: "r1", amount: 10.5 })
    )) as Response;

    expect(res.status).toBe(200);
    expect(idem.remember).toHaveBeenCalledWith(
      { uid: "user-1", scope: "wallet.complete", key: "key-2" },
      { status: 200, body: { success: true, transactionId: "txn-1" } }
    );
  });

  it("touches the store only when the caller sent a key", async () => {
    mockRequireAuth.mockResolvedValue(AUTH as never);
    mockProcess.mockResolvedValue({ success: true, transactionId: "txn-1" });

    const res = (await POST(
      makeRequest({ requestId: "r1", amount: 10.5 })
    )) as Response;

    expect(res.status).toBe(200);
    expect(idem.claim).not.toHaveBeenCalled();
    expect(idem.remember).not.toHaveBeenCalled();
  });

  it("maps known service errors to HTTP responses", async () => {
    mockRequireAuth.mockResolvedValue(AUTH as never);
    mockProcess.mockRejectedValue(new Error("INSUFFICIENT_BALANCE"));

    const res = (await POST(
      makeRequest({ requestId: "r1", amount: 10.5 })
    )) as Response;
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("INSUFFICIENT_BALANCE");
    expect(body.success).toBe(false);
  });
});
