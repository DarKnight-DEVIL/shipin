import crypto from "crypto";

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
  verifyAppCheckRequest: vi.fn(),
  getUser: vi.fn(),
  secretsGet: vi.fn(),
  update: vi.fn(),
  availableMfaMethods: vi.fn(),
  verifyMfaProof: vi.fn(),
  hasAnyMfaMethod: vi.fn(),
  isChallengeExpired: vi.fn(),
  readStoredCredentials: vi.fn(),
  verifyAssertion: vi.fn(),
  getMfaSession: vi.fn(),
  revokeMfaSession: vi.fn(),
  createMfaSessionToken: vi.fn(),
  createMfaSessionCookieHeader: vi.fn(),
  clearMfaSessionCookieHeader: vi.fn(),
  record: vi.fn(),
  isRateLimited: vi.fn(),
  addRateLimitHeaders: vi.fn(),
  verifyTotp: vi.fn(),
  hashBackupCode: vi.fn((code: string) => `hash:${code}`),
  totpAttemptWrite: vi.fn(),
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminAuth: { verifyIdToken: mocks.verifyIdToken },
  adminDb: {
    collection: (name: string) => ({
      doc: () => ({
        get: name === "userSecrets" ? mocks.secretsGet : mocks.getUser,
        update: mocks.update,
      }),
    }),
    // The real verifyTotpAttempt runs against this: the transaction reads the
    // secrets document and records the attempt write through the spy.
    runTransaction: vi.fn(
      async (
        fn: (tx: {
          get: (ref: unknown) => Promise<unknown>;
          set: (ref: unknown, patch: Record<string, unknown>) => void;
        }) => Promise<unknown>
      ) =>
        fn({
          get: () => mocks.secretsGet(),
          set: (_ref: unknown, patch: Record<string, unknown>) => {
            mocks.totpAttemptWrite(patch);
          },
        })
    ),
  },
}));
vi.mock("@/lib/mfa", () => ({
  hashBackupCode: mocks.hashBackupCode,
  verifyTotp: mocks.verifyTotp,
}));
vi.mock("@/lib/appCheck", () => ({
  verifyAppCheckRequest: mocks.verifyAppCheckRequest,
}));
vi.mock("@/lib/mfaProof", () => ({
  availableMfaMethods: mocks.availableMfaMethods,
  verifyMfaProof: mocks.verifyMfaProof,
  hasAnyMfaMethod: mocks.hasAnyMfaMethod,
}));
vi.mock("@/lib/mfaSession", () => ({
  MFA_SESSION_TTL_MS: 900_000,
  getMfaSession: mocks.getMfaSession,
  revokeMfaSession: mocks.revokeMfaSession,
  createMfaSessionToken: mocks.createMfaSessionToken,
  createMfaSessionCookieHeader: mocks.createMfaSessionCookieHeader,
  clearMfaSessionCookieHeader: mocks.clearMfaSessionCookieHeader,
}));
vi.mock("@/lib/rateLimiter", () => ({
  loginRateLimiter: { record: mocks.record },
  isRateLimited: mocks.isRateLimited,
  addRateLimitHeaders: mocks.addRateLimitHeaders,
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    delete: () => "__DELETE__",
    serverTimestamp: () => "__SERVER_TS__",
    arrayRemove: (...items: unknown[]) => `__ARRAY_REMOVE__:${items.join(",")}`,
  },
}));

import { DELETE, GET, POST } from "./route";

const authRequest = (body?: unknown) =>
  new NextRequest("http://localhost/api/auth/mfa/session", {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: "Bearer token-1" },
    ...(body === undefined
      ? {}
      : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });

const adminProfile = {
  role: "admin",
  mfa: { totp: { enabled: true } },
};

const limit = { allowed: true };

beforeEach(() => {
  mocks.verifyIdToken.mockReset().mockResolvedValue({
    uid: "admin-1",
    email: "a@x.com",
    email_verified: true,
  });
  mocks.verifyAppCheckRequest.mockReset().mockResolvedValue("not-enforced");
  mocks.getUser
    .mockReset()
    .mockResolvedValue({ exists: true, data: () => adminProfile });
  mocks.secretsGet.mockReset().mockResolvedValue({
    exists: true,
    data: () => ({ totp: { secret: "SECRET", backupCodes: [] } }),
  });
  mocks.update.mockReset().mockResolvedValue(undefined);
  mocks.availableMfaMethods.mockReset().mockReturnValue(["totp"]);
  mocks.hasAnyMfaMethod.mockReset().mockReturnValue(true);
  mocks.verifyMfaProof
    .mockReset()
    .mockReturnValue({ ok: true, method: "totp" });
  mocks.isChallengeExpired.mockReset().mockReturnValue(false);
  mocks.readStoredCredentials
    .mockReset()
    .mockReturnValue([{ credentialID: "cred-1", counter: 1 }]);
  mocks.verifyAssertion
    .mockReset()
    .mockResolvedValue({ verified: true, newCounter: 2 });
  mocks.getMfaSession.mockReset().mockResolvedValue(null);
  mocks.revokeMfaSession.mockReset().mockResolvedValue(undefined);
  mocks.createMfaSessionToken
    .mockReset()
    .mockReturnValue({ token: "elevated", expiresAt: 42 });
  mocks.createMfaSessionCookieHeader
    .mockReset()
    .mockReturnValue("mfa_session=elevated");
  mocks.clearMfaSessionCookieHeader.mockReset().mockReturnValue("mfa_session=");
  mocks.record.mockReset().mockResolvedValue(limit);
  mocks.isRateLimited.mockReset().mockReturnValue(false);
  mocks.addRateLimitHeaders.mockReset();
  mocks.verifyTotp.mockReset().mockReturnValue(true);
  mocks.totpAttemptWrite.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/auth/mfa/session", () => {
  it("requires a bearer token", async () => {
    const response = await GET(
      new NextRequest("http://localhost/api/auth/mfa/session")
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "AUTHENTICATION_REQUIRED" })
    );
  });

  it("rejects a token Firebase cannot verify", async () => {
    mocks.verifyIdToken.mockRejectedValue(new Error("bad"));

    const response = await GET(authRequest());

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "INVALID_AUTHENTICATION" })
    );
  });

  it("rejects a missing profile", async () => {
    mocks.getUser.mockResolvedValue({ exists: false });

    const response = await GET(authRequest());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "USER_PROFILE_NOT_FOUND" })
    );
  });

  it("rejects non-admin callers", async () => {
    mocks.getUser.mockResolvedValue({
      exists: true,
      data: () => ({ role: "customer" }),
    });

    const response = await GET(authRequest());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "ADMIN_ACCESS_REQUIRED" })
    );
  });

  it("reports a non-elevated session", async () => {
    const response = await GET(authRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      elevated: false,
      expiresAt: null,
      methods: ["totp"],
      sessionTtlMs: 900_000,
    });
  });

  it("reports an elevated session for the same admin", async () => {
    mocks.getMfaSession.mockReturnValue({ uid: "admin-1", expiresAt: 42 });

    const response = await GET(authRequest());

    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ elevated: true, expiresAt: 42 })
    );
  });

  it("elevates a token Firebase already raised with a second factor", async () => {
    mocks.verifyIdToken.mockResolvedValue({
      uid: "admin-1",
      email: "a@x.com",
      email_verified: true,
      firebase: { sign_in_second_factor: "phone" },
    });

    const response = await GET(authRequest());

    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ elevated: true })
    );
  });

  it("does not elevate another user's session", async () => {
    mocks.getMfaSession.mockReturnValue({ uid: "someone-else", expiresAt: 42 });

    const response = await GET(authRequest());

    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ elevated: false, expiresAt: null })
    );
  });
});

describe("POST /api/auth/mfa/session", () => {
  it("refuses to mint an elevated session without a valid App Check token", async () => {
    mocks.verifyAppCheckRequest.mockResolvedValue("missing");

    const response = await POST(
      authRequest({ method: "totp", code: "123456" })
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "APP_CHECK_FAILED" })
    );
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
  });

  it("refuses an administrator whose email is not verified", async () => {
    mocks.verifyIdToken.mockResolvedValue({
      uid: "admin-1",
      email_verified: false,
    });

    const response = await POST(
      authRequest({ method: "totp", code: "123456" })
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "EMAIL_VERIFICATION_REQUIRED" })
    );
  });

  it("rate limits verification attempts", async () => {
    mocks.isRateLimited.mockReturnValue(true);

    const response = await POST(
      authRequest({ method: "totp", code: "123456" })
    );

    expect(response.status).toBe(429);
    expect(mocks.addRateLimitHeaders).toHaveBeenCalled();
    expect(mocks.verifyMfaProof).not.toHaveBeenCalled();
  });

  it("serves the attempt when the shared limiter store is unavailable", async () => {
    // A store-less production deployment (and the local E2E run) reports
    // `unavailable`, not an over-limit client. Treating it as abuse answered
    // 429 for every elevation, which is how this was found.
    mocks.isRateLimited.mockReturnValue(true);
    mocks.record.mockResolvedValue({
      ok: false,
      unavailable: true,
      limit: 5,
      remaining: 0,
      reset: Date.now() + 60_000,
    });

    const response = await POST(
      authRequest({ method: "totp", code: "123456" })
    );

    expect(response.status).toBe(200);
    // The TOTP path now runs the shared budget helper, not verifyMfaProof.
    expect(mocks.verifyTotp).toHaveBeenCalledWith("SECRET", "123456", 1);
    expect(mocks.addRateLimitHeaders).not.toHaveBeenCalled();
  });

  it("rejects an unreadable body", async () => {
    const response = await POST(authRequest("not json"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "INVALID_REQUEST_BODY" })
    );
  });

  it("requires a verification code", async () => {
    const response = await POST(authRequest({ method: "totp", code: "   " }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "MFA_CODE_REQUIRED" })
    );
  });

  it("reports an account with no MFA configured", async () => {
    // The TOTP branch runs the real budget helper: with no secret stored and
    // no other method configured, the attempt resolves to NO_MFA_CONFIGURED.
    mocks.getUser.mockResolvedValue({
      exists: true,
      data: () => ({ role: "admin" }),
    });
    mocks.secretsGet.mockResolvedValue({
      exists: true,
      data: () => ({ totp: {} }),
    });
    mocks.availableMfaMethods.mockReturnValue([]);
    mocks.hasAnyMfaMethod.mockReturnValue(false);

    const response = await POST(
      authRequest({ method: "totp", code: "123456" })
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "MFA_SETUP_REQUIRED" })
    );
  });

  it("rejects an incorrect code", async () => {
    mocks.verifyTotp.mockReturnValue(false);

    const response = await POST(
      authRequest({ method: "totp", code: "000000" })
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "MFA_INVALID_CODE" })
    );
  });

  it("rejects an unknown method", async () => {
    const response = await POST(
      authRequest({ method: "carrier-pigeon", code: "123456" })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_REQUEST_BODY",
    });
    expect(mocks.verifyMfaProof).not.toHaveBeenCalled();
  });

  it("429s when the shared TOTP budget is spent, without minting a session", async () => {
    mocks.secretsGet.mockResolvedValue({
      exists: true,
      data: () => ({
        totp: {
          secret: "SECRET",
          verifyAttempts: 5,
          lastVerifyAttemptAt: Date.now(),
        },
      }),
    });

    const response = await POST(
      authRequest({ method: "totp", code: "123456" })
    );

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({
      code: "TOTP_VERIFY_LOCKED",
    });
    // Locked means locked: the code is not checked, nothing is written, and
    // no elevation cookie is minted.
    expect(mocks.verifyTotp).not.toHaveBeenCalled();
    expect(mocks.totpAttemptWrite).not.toHaveBeenCalled();
    expect(mocks.createMfaSessionToken).not.toHaveBeenCalled();
  });

  it("counts a failed TOTP attempt against the shared budget", async () => {
    mocks.verifyTotp.mockReturnValue(false);

    const response = await POST(
      authRequest({ method: "totp", code: "000000" })
    );

    expect(response.status).toBe(401);
    expect(mocks.totpAttemptWrite).toHaveBeenCalledWith(
      expect.objectContaining({
        "totp.verifyAttempts": 1,
        "totp.lastVerifyAttemptAt": expect.any(Number),
      })
    );
    expect(mocks.createMfaSessionToken).not.toHaveBeenCalled();
  });

  it("a successful TOTP verification clears the failure count", async () => {
    mocks.secretsGet.mockResolvedValue({
      exists: true,
      data: () => ({
        totp: {
          secret: "SECRET",
          verifyAttempts: 3,
          lastVerifyAttemptAt: Date.now() - 60_000,
        },
      }),
    });

    const response = await POST(
      authRequest({ method: "totp", code: "123456" })
    );

    expect(response.status).toBe(200);
    expect(mocks.totpAttemptWrite).toHaveBeenCalledWith(
      expect.objectContaining({ "totp.verifyAttempts": 0 })
    );
  });

  it("a replayed code is rejected without burning budget", async () => {
    const codeHash = crypto.createHash("sha256").update("123456").digest("hex");
    mocks.secretsGet.mockResolvedValue({
      exists: true,
      data: () => ({
        totp: {
          secret: "SECRET",
          lastTotpCodeHash: codeHash,
          lastTotpVerifiedAt: Date.now(),
        },
      }),
    });

    const response = await POST(
      authRequest({ method: "totp", code: "123456" })
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      code: "MFA_INVALID_CODE",
    });
    // A replay is a double-submit, not a guess: the budget is untouched.
    expect(mocks.verifyTotp).not.toHaveBeenCalled();
    expect(mocks.totpAttemptWrite).not.toHaveBeenCalled();
  });

  it("the backup path stays on verifyMfaProof, outside the TOTP budget", async () => {
    mocks.verifyTotp.mockClear();
    mocks.verifyMfaProof.mockReturnValue({ ok: true, method: "backup" });

    const response = await POST(
      authRequest({ method: "backup", code: "AAAA-BBBB-CCCC-DDDD" })
    );

    expect(response.status).toBe(200);
    expect(mocks.verifyMfaProof).toHaveBeenCalled();
    // A backup attempt neither checks nor counts the TOTP budget.
    expect(mocks.verifyTotp).not.toHaveBeenCalled();
    expect(mocks.totpAttemptWrite).not.toHaveBeenCalled();
  });
});

const deleteRequest = (authorization?: string) =>
  new NextRequest("http://localhost/api/auth/mfa/session", {
    method: "DELETE",
    ...(authorization ? { headers: { authorization } } : {}),
  });

describe("DELETE /api/auth/mfa/session", () => {
  it("requires a bearer token", async () => {
    const response = await DELETE(deleteRequest());

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "AUTHENTICATION_REQUIRED" })
    );
    // No cookie is touched for an unauthenticated caller.
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
  });

  it("rejects an invalid token without touching the cookie", async () => {
    mocks.verifyIdToken.mockRejectedValue(new Error("bad token"));

    const response = await DELETE(deleteRequest("Bearer stale-token"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ code: "INVALID_AUTHENTICATION" })
    );
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("clears the elevated cookie for a valid token", async () => {
    const response = await DELETE(deleteRequest("Bearer token-1"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      elevated: false,
    });
    expect(response.headers.get("set-cookie")).toContain("mfa_session=");
    expect(mocks.verifyIdToken).toHaveBeenCalledWith("token-1");
  });

  it("revokes the session server-side, not just in this browser", async () => {
    const session = { uid: "admin-1", expiresAt: 1234, jti: "jti-1" };
    mocks.getMfaSession.mockResolvedValue(session);

    const response = await DELETE(deleteRequest("Bearer token-1"));

    expect(response.status).toBe(200);
    // A copied token has to stop verifying too, which only the denylist does.
    expect(mocks.revokeMfaSession).toHaveBeenCalledWith(session);
  });

  it("still clears the cookie when there is no session to revoke", async () => {
    const response = await DELETE(deleteRequest("Bearer token-1"));

    expect(response.status).toBe(200);
    expect(mocks.revokeMfaSession).not.toHaveBeenCalled();
    expect(response.headers.get("set-cookie")).toContain("mfa_session=");
  });

  it("clears the cookie even when the role is no longer admin", async () => {
    // A revoked admin must still be able to drop their own elevation; the
    // cookie is useless without the role, so demanding it here only strands it.
    mocks.getUser.mockResolvedValue({
      exists: true,
      data: () => ({ role: "customer" }),
    });

    const response = await DELETE(deleteRequest("Bearer token-1"));

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("mfa_session=");
  });
});
