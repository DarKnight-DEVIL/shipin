import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAuthWithProfile: vi.fn(),
  getUser: vi.fn(),
  updateUser: vi.fn(),
  revokeRefreshTokens: vi.fn(),
  fetch: vi.fn(),
  reserveAttempt: vi.fn(),
  clearAttempts: vi.fn(),
  refundAttempt: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireAuthWithProfile: mocks.requireAuthWithProfile,
}));
vi.mock("@/lib/firebaseAdmin", () => ({
  adminAuth: {
    getUser: mocks.getUser,
    updateUser: mocks.updateUser,
    revokeRefreshTokens: mocks.revokeRefreshTokens,
  },
}));
vi.mock("@/config/env", () => ({
  clientEnv: { NEXT_PUBLIC_FIREBASE_API_KEY: "test-key" },
}));
vi.mock("@/lib/passwordChangeAttempts", () => ({
  reserveCurrentPasswordAttempt: mocks.reserveAttempt,
  clearCurrentPasswordAttempts: mocks.clearAttempts,
  refundCurrentPasswordAttempt: mocks.refundAttempt,
}));

import { POST } from "./route";

const request = (body: unknown) =>
  new NextRequest("http://localhost/api/user/password", {
    method: "POST",
    body: JSON.stringify(body),
  });

beforeEach(() => {
  mocks.requireAuthWithProfile.mockReset().mockResolvedValue({
    token: { uid: "user-1" },
    profile: { uid: "user-1" },
  });
  mocks.getUser.mockReset().mockResolvedValue({
    uid: "user-1",
    email: "ada@example.com",
    providerData: [{ providerId: "password" }],
  });
  mocks.updateUser.mockReset().mockResolvedValue(undefined);
  mocks.revokeRefreshTokens.mockReset().mockResolvedValue(undefined);
  mocks.fetch.mockReset().mockResolvedValue({ ok: true });
  mocks.reserveAttempt
    .mockReset()
    .mockResolvedValue({ allowed: true, attempts: 1 });
  mocks.clearAttempts.mockReset().mockResolvedValue(undefined);
  mocks.refundAttempt.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/user/password", () => {
  it("returns the auth failure untouched", async () => {
    mocks.requireAuthWithProfile.mockResolvedValue(
      NextResponse.json({ success: false }, { status: 401 })
    );

    const response = await POST(request({}));

    expect(response.status).toBe(401);
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it("enforces the password policy on the server", async () => {
    const response = await POST(
      request({ currentPassword: "oldpass1", newPassword: "short" })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "WEAK_PASSWORD",
    });
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it("refuses when the current password is wrong", async () => {
    mocks.fetch.mockResolvedValue({ ok: false });
    const response = await POST(
      request({ currentPassword: "wrongpass1", newPassword: "newpass123" })
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_CREDENTIALS",
    });
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it("reports a verification outage instead of a wrong password", async () => {
    // The deadline aborted the call; the password itself was never judged.
    mocks.fetch.mockRejectedValue(
      new DOMException("The operation timed out.", "AbortError")
    );

    const response = await POST(
      request({ currentPassword: "oldpass1", newPassword: "newpass123" })
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      code: "EXTERNAL_SERVICE_ERROR",
    });
    expect(mocks.updateUser).not.toHaveBeenCalled();
    // The password was never judged, so the attempt is not spent.
    expect(mocks.refundAttempt).toHaveBeenCalledWith("user-1");
  });

  it("refuses a locked account without asking Identity Toolkit", async () => {
    mocks.reserveAttempt.mockResolvedValue({
      allowed: false,
      retryAfterMs: 15 * 60 * 1000,
    });

    const response = await POST(
      request({ currentPassword: "oldpass1", newPassword: "newpass123" })
    );

    expect(response.status).toBe(429);
    // Seconds, so a client can wait the budget out instead of guessing.
    expect(response.headers.get("retry-after")).toBe("900");
    await expect(response.json()).resolves.toMatchObject({
      code: "PASSWORD_VERIFY_LOCKED",
      error: "Too many failed attempts. Try again in 15 minutes.",
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it("spends the attempt before verifying", async () => {
    await POST(
      request({ currentPassword: "oldpass1", newPassword: "newpass123" })
    );

    expect(mocks.reserveAttempt).toHaveBeenCalledWith("user-1");
  });

  it("clears the attempt budget after a correct password", async () => {
    const response = await POST(
      request({ currentPassword: "oldpass1", newPassword: "newpass123" })
    );

    expect(response.status).toBe(200);
    expect(mocks.clearAttempts).toHaveBeenCalledWith("user-1");
  });

  it("requires the current password for an account that has one", async () => {
    const response = await POST(request({ newPassword: "newpass123" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "CURRENT_PASSWORD_REQUIRED",
    });
  });

  it("changes the password and revokes other sessions", async () => {
    const response = await POST(
      request({ currentPassword: "oldpass1", newPassword: "newpass123" })
    );

    expect(response.status).toBe(200);
    expect(mocks.fetch.mock.calls[0][0]).toContain("signInWithPassword");
    // The re-verification carries a deadline: a hung Identity Toolkit call must
    // abort instead of holding the route open for the whole invocation.
    expect(mocks.fetch.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    expect(mocks.updateUser).toHaveBeenCalledWith("user-1", {
      password: "newpass123",
    });
    expect(mocks.revokeRefreshTokens).toHaveBeenCalledWith("user-1");
  });

  it("sets a first password without one when the account has no password provider", async () => {
    mocks.getUser.mockResolvedValue({
      uid: "user-1",
      email: "ada@example.com",
      providerData: [{ providerId: "google.com" }],
    });

    const response = await POST(request({ newPassword: "newpass123" }));

    expect(response.status).toBe(200);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.updateUser).toHaveBeenCalledWith("user-1", {
      password: "newpass123",
    });
  });
});
