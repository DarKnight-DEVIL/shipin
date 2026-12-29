/**
 * Tests for the administrator authorization gate.
 *
 * The gate is security-critical, so each refusal reason is asserted
 * individually: authentication, role, MFA setup, and each MFA factor.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  users: new Map<string, Record<string, unknown>>(),
  secrets: new Map<string, Record<string, unknown>>(),
  updates: [] as {
    collection: string;
    uid: string;
    data: Record<string, unknown>;
  }[],
  verifyIdToken: vi.fn(),
  verifyAppCheckRequest: vi.fn(),
  verifyTotp: vi.fn(),
  verifyBackupCode: vi.fn(),
  getUser: vi.fn(),
  getMfaSession: vi.fn(),
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminAuth: { verifyIdToken: mocks.verifyIdToken, getUser: mocks.getUser },
  adminDb: {
    collection: (collection: string) => ({
      doc: (uid: string) => ({
        uid,
        get: async () => {
          const data =
            collection === "userSecrets"
              ? mocks.secrets.get(uid)
              : mocks.users.get(uid);
          return { exists: data !== undefined, data: () => data };
        },
        update: async (data: Record<string, unknown>) => {
          mocks.updates.push({ collection, uid, data });
        },
      }),
    }),
    // The attempt budget is checked, verified and written in one transaction;
    // this runs it against the same maps the plain reads use.
    runTransaction: async (run: (transaction: unknown) => Promise<unknown>) =>
      run({
        get: async (ref: { uid: string }) => {
          const data = mocks.secrets.get(ref.uid);
          return { exists: data !== undefined, data: () => data };
        },
        set: (
          ref: { uid: string },
          data: Record<string, unknown>,
          options?: { merge?: boolean }
        ) => {
          mocks.secrets.set(ref.uid, {
            ...(options?.merge ? mocks.secrets.get(ref.uid) : {}),
            ...data,
          });
        },
      }),
  },
}));

vi.mock("@/lib/appCheck", () => ({
  verifyAppCheckRequest: mocks.verifyAppCheckRequest,
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    delete: () => "__DELETE__",
    arrayRemove: (value: unknown) => ({ arrayRemove: value }),
    serverTimestamp: () => "__SERVER_TS__",
    increment: (value: number) => ({ __INCREMENT__: value }),
  },
}));

vi.mock("@/lib/mfa", () => ({
  verifyTotp: mocks.verifyTotp,
  verifyBackupCode: mocks.verifyBackupCode,
}));

vi.mock("@/lib/mfaSession", () => ({
  getMfaSession: mocks.getMfaSession,
}));

// Imported per file instead of statically: with a shared module registry the
// first file to import adminAuth decides which `@/lib/firebaseAdmin` mock it
// binds to, so a static import can inherit another file's database stub.
let getAdminAuthError: typeof import("./adminAuth").getAdminAuthError;
let requireAdmin: typeof import("./adminAuth").requireAdmin;

const UID = "admin-1";

function request(headers: Record<string, string> = {}): Request {
  return new Request(
    "https://shipin-web.contact-shipin.workers.dev/api/admin/x",
    { headers }
  );
}

function bearer(headers: Record<string, string> = {}): Request {
  return request({ authorization: "Bearer id-token", ...headers });
}

function adminUser(overrides: Record<string, unknown> = {}) {
  return {
    role: "admin",
    email: "admin@shipin.app",
    mfa: { totp: { enabled: true } },
    ...overrides,
  };
}

beforeEach(async () => {
  vi.resetModules();
  ({ getAdminAuthError, requireAdmin } = await import("./adminAuth"));
  mocks.users.clear();
  mocks.secrets.clear();
  mocks.updates.length = 0;
  mocks.verifyIdToken.mockReset();
  mocks.verifyAppCheckRequest.mockReset();
  mocks.verifyAppCheckRequest.mockResolvedValue("not-enforced");
  mocks.verifyTotp.mockReset();
  mocks.verifyBackupCode.mockReset();
  mocks.getUser.mockReset();
  mocks.getUser.mockResolvedValue({ multiFactor: { enrolledFactors: [] } });

  mocks.getMfaSession.mockReset();
  mocks.getMfaSession.mockReturnValue(null);
  mocks.verifyIdToken.mockResolvedValue({
    uid: UID,
    email: "token@shipin.app",
    email_verified: true,
  });
  mocks.users.set(UID, adminUser());
  mocks.secrets.set(UID, {
    totp: { secret: "SECRET", backupCodes: ["hash-1"] },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("requireAdmin — authentication", () => {
  it("requires an authorization header", async () => {
    await expect(requireAdmin(request())).rejects.toThrow(
      "AUTHENTICATION_REQUIRED"
    );
  });

  it("requires the Bearer scheme", async () => {
    await expect(
      requireAdmin(request({ authorization: "Basic abc" }))
    ).rejects.toThrow("AUTHENTICATION_REQUIRED");
  });

  it("rejects an empty bearer token", async () => {
    await expect(
      requireAdmin(request({ authorization: "Bearer " }))
    ).rejects.toThrow("AUTHENTICATION_REQUIRED");
  });

  it("rejects a token that does not verify", async () => {
    mocks.verifyIdToken.mockRejectedValue(new Error("expired"));

    await expect(requireAdmin(bearer())).rejects.toThrow(
      "INVALID_AUTHENTICATION"
    );
  });

  it("checks the token for revocation so a ban takes effect immediately", async () => {
    await expect(requireAdmin(bearer())).rejects.toThrow("MFA_REQUIRED");

    // 1h-stale ID tokens still verify; only the revoked-token check (the second
    // argument) makes a disabled/revoked Firebase account stop working now.
    expect(mocks.verifyIdToken).toHaveBeenCalledWith("id-token", true);
  });
});

describe("requireAdmin — profile and role", () => {
  it("requires an existing profile", async () => {
    mocks.verifyIdToken.mockResolvedValue({
      uid: "missing-user",
      email_verified: true,
    });

    await expect(requireAdmin(bearer())).rejects.toThrow(
      "USER_PROFILE_NOT_FOUND"
    );
  });

  it("requires the admin role", async () => {
    mocks.users.set(UID, adminUser({ role: "customer" }));

    await expect(requireAdmin(bearer())).rejects.toThrow(
      "ADMIN_ACCESS_REQUIRED"
    );
  });

  it.each([
    [{ disabled: true }, "ACCOUNT_DISABLED"],
    [{ suspended: true }, "ACCOUNT_SUSPENDED"],
    [{ banned: true }, "ACCOUNT_BANNED"],
    [{ deletedAt: new Date() }, "ACCOUNT_DELETED"],
  ])("refuses a blocked administrator (%j)", async (block, code) => {
    mocks.users.set(UID, adminUser(block));

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "123456" }))
    ).rejects.toThrow(code);
  });

  it("verifies a supplied TOTP code before rejecting it", async () => {
    //
    // The work happens either way, so response time does not reveal whether the
    // code - or the account - is the part that failed. This used to be written
    // against an account whose only factor was a security key; that account now
    // has no factor at all, and MFA_SETUP_REQUIRED answers before any code is read.
    mocks.users.set(
      UID,
      adminUser({
        mfa: { totp: { enabled: true } },
      })
    );
    mocks.verifyTotp.mockReturnValue(false);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "123456" }))
    ).rejects.toThrow("MFA_REQUIRED");

    // Once per request. The failure path used to check the code a second time
    // "for timing", which only made a failure slower than a success.
    expect(mocks.verifyTotp).toHaveBeenCalledTimes(1);
  });

  it("checks account state before MFA so a banned admin never reaches a factor", async () => {
    mocks.users.set(UID, adminUser({ banned: true }));

    await expect(requireAdmin(bearer())).rejects.toThrow("ACCOUNT_BANNED");
    expect(mocks.verifyTotp).not.toHaveBeenCalled();
  });
});

describe("requireAdmin — elevated MFA session", () => {
  it("accepts a verified session for an admin with an authenticator app", async () => {
    mocks.users.set(
      UID,
      adminUser({
        mfa: { totp: { enabled: true } },
      })
    );
    mocks.getMfaSession.mockReturnValue({
      uid: UID,
      expiresAt: Date.now() + 60_000,
    });

    await expect(requireAdmin(bearer())).resolves.toMatchObject({
      uid: UID,
      mfaVerified: true,
    });
  });

  it("ignores a session issued to another account", async () => {
    mocks.users.set(
      UID,
      adminUser({
        mfa: { totp: { enabled: true } },
      })
    );
    mocks.getMfaSession.mockReturnValue({
      uid: "someone-else",
      expiresAt: Date.now() + 60_000,
    });

    await expect(requireAdmin(bearer())).rejects.toThrow("MFA_REQUIRED");
  });

  it("still requires a code when there is no session", async () => {
    mocks.users.set(
      UID,
      adminUser({
        mfa: { totp: { enabled: true } },
      })
    );

    await expect(requireAdmin(bearer())).rejects.toThrow("MFA_REQUIRED");
  });
});

describe("requireAdmin — MFA enforcement", () => {
  it("demands enrolment when no factor is configured", async () => {
    mocks.users.set(UID, adminUser({ mfa: {} }));

    await expect(requireAdmin(bearer())).rejects.toThrow("MFA_SETUP_REQUIRED");
  });

  it("demands a code when factors exist but none is supplied", async () => {
    await expect(requireAdmin(bearer())).rejects.toThrow("MFA_REQUIRED");
  });

  it("accepts a valid TOTP code", async () => {
    mocks.verifyTotp.mockReturnValue(true);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "123456" }))
    ).resolves.toEqual({
      uid: UID,
      email: "token@shipin.app",
      displayName: undefined,
      mfaVerified: true,
    });
    expect(mocks.verifyTotp).toHaveBeenCalledWith("SECRET", "123456", 1);
  });

  it("accepts the same TOTP code on back-to-back requests", async () => {
    /*
     * Header-based TOTP is per-request proof, and a client cannot mint a different
     * code inside the 30-second step the code is valid for. Refusing the repeat - as
     * an earlier draft of the replay guard did - broke the second of two legitimate
     * admin calls, which is what the refund smoke test does constantly. The replay
     * refusal lives in the elevation route, where a code mints a lasting session.
     */
    mocks.verifyTotp.mockReturnValue(true);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "123456" }))
    ).resolves.toMatchObject({ mfaVerified: true });
    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "123456" }))
    ).resolves.toMatchObject({ mfaVerified: true });
    // One verification per request, so two requests are two calls.
    expect(mocks.verifyTotp).toHaveBeenCalledTimes(2);
  });

  it("does not record a replay marker from a header verification", async () => {
    // The elevation route owns `lastTotpCodeHash`: a marker written on every admin
    // API call would make the elevation route refuse a code that merely authenticated
    // a read, not an elevation.
    mocks.verifyTotp.mockReturnValue(true);

    await requireAdmin(bearer({ "x-mfa-totp": "123456" }));

    expect(
      mocks.updates.filter(
        (update) =>
          update.collection === "userSecrets" &&
          "totp.lastTotpCodeHash" in update.data
      )
    ).toEqual([]);
  });

  it("rejects an invalid TOTP code", async () => {
    mocks.verifyTotp.mockReturnValue(false);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "000000" }))
    ).rejects.toThrow("MFA_REQUIRED");
  });

  it("accepts a valid backup code", async () => {
    mocks.verifyBackupCode.mockReturnValue(0);

    await expect(
      requireAdmin(bearer({ "x-mfa-backup": "abcd-efgh" }))
    ).resolves.toMatchObject({ mfaVerified: true });
    expect(mocks.verifyBackupCode).toHaveBeenCalledWith("abcd-efgh", [
      "hash-1",
    ]);
  });

  it("rejects an unknown backup code", async () => {
    mocks.verifyBackupCode.mockReturnValue(-1);

    await expect(
      requireAdmin(bearer({ "x-mfa-backup": "wrong" }))
    ).rejects.toThrow("MFA_REQUIRED");
  });

  it("accepts a token Firebase already elevated with a second factor", async () => {
    // Identity Platform verifies SMS itself, so a token carrying
    // sign_in_second_factor could not exist before that challenge passed.
    mocks.users.set(UID, adminUser({ mfa: {} }));
    mocks.verifyIdToken.mockResolvedValue({
      uid: UID,
      email: "token@shipin.app",
      email_verified: true,
      firebase: { sign_in_second_factor: "phone" },
    });

    await expect(requireAdmin(bearer())).resolves.toMatchObject({
      mfaVerified: true,
    });
  });

  it("treats an Auth-enrolled factor as configured MFA", async () => {
    mocks.users.set(UID, adminUser({ mfa: {} }));
    mocks.getUser.mockResolvedValue({
      multiFactor: {
        enrolledFactors: [{ factorId: "phone", phoneNumber: "+15551234567" }],
      },
    });

    await expect(requireAdmin(bearer())).rejects.toThrow("MFA_REQUIRED");
    expect(mocks.getUser).toHaveBeenCalledWith(UID);
  });

  it("ignores the removed custom SMS header", async () => {
    mocks.users.set(UID, adminUser({ mfa: {} }));

    await expect(
      requireAdmin(bearer({ "x-mfa-sms": "123456" }))
    ).rejects.toThrow("MFA_SETUP_REQUIRED");
  });

  it("ignores a WebAuthn header at the gate (fail closed)", async () => {
    /*
     * Security keys are gone, so the header is now simply an unknown header - and an
     * unknown header must never be proof. This is the fail-closed case, not a
     * compatibility one.
     */
    mocks.users.set(
      UID,
      adminUser({
        mfa: { totp: { enabled: true } },
      })
    );

    await expect(
      requireAdmin(bearer({ "x-mfa-webauthn": "assertion" }))
    ).rejects.toThrow("MFA_REQUIRED");
  });

  it("falls back to the stored profile for identity fields", async () => {
    mocks.verifyIdToken.mockResolvedValue({ uid: UID, email_verified: true });
    mocks.users.set(UID, adminUser({ displayName: "Stored Admin" }));
    mocks.verifyTotp.mockReturnValue(true);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "123456" }))
    ).resolves.toEqual({
      uid: UID,
      email: "admin@shipin.app",
      displayName: "Stored Admin",
      mfaVerified: true,
    });
  });
});

describe("requireAdmin — App Check and verified email", () => {
  it("rejects a request without an App Check token when enforcement is on", async () => {
    mocks.verifyAppCheckRequest.mockResolvedValue("missing");

    await expect(requireAdmin(bearer())).rejects.toThrow("APP_CHECK_FAILED");

    // The gate runs before token verification, so an unverified client never
    // costs a Firebase lookup.
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
  });

  it("rejects an invalid App Check token", async () => {
    mocks.verifyAppCheckRequest.mockResolvedValue("invalid");

    await expect(requireAdmin(bearer())).rejects.toThrow("APP_CHECK_FAILED");
  });

  it("rejects an administrator whose email is not verified", async () => {
    mocks.verifyIdToken.mockResolvedValue({ uid: UID, email_verified: false });

    await expect(requireAdmin(bearer())).rejects.toThrow(
      "EMAIL_VERIFICATION_REQUIRED"
    );
  });

  it("accepts a verified administrator once App Check and MFA pass", async () => {
    mocks.verifyTotp.mockReturnValue(true);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "123456" }))
    ).resolves.toMatchObject({ uid: UID, mfaVerified: true });
  });
});

describe("requireAdmin — TOTP attempt budget", () => {
  function spendBudget(attempts: number) {
    mocks.secrets.set(UID, {
      totp: {
        secret: "SECRET",
        backupCodes: ["hash-1"],
        verifyAttempts: attempts,
        lastVerifyAttemptAt: Date.now() - 60_000,
      },
    });
  }

  it("counts a failed code against the shared failure budget", async () => {
    mocks.verifyTotp.mockReturnValue(false);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "000000" }))
    ).rejects.toThrow("MFA_REQUIRED");

    // Written through the budget transaction, so the stored record is the check.
    expect(mocks.secrets.get(UID)).toMatchObject({
      "totp.verifyAttempts": 1,
      "totp.lastVerifyAttemptAt": expect.any(Number),
    });
  });

  it("refuses to check a code once the budget is spent", async () => {
    spendBudget(5);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "123456" }))
    ).rejects.toThrow("MFA_LOCKED");

    // No verification, so no oracle and no further state change: guessing stops
    // for the lockout window instead of continuing at the API rate limit.
    expect(mocks.verifyTotp).not.toHaveBeenCalled();
    expect(mocks.updates).toEqual([]);
  });

  it("checks codes again after the lockout window has passed", async () => {
    mocks.secrets.set(UID, {
      totp: {
        secret: "SECRET",
        backupCodes: ["hash-1"],
        verifyAttempts: 5,
        lastVerifyAttemptAt: Date.now() - 16 * 60 * 1000,
      },
    });
    mocks.verifyTotp.mockReturnValue(true);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "123456" }))
    ).resolves.toMatchObject({ mfaVerified: true });

    expect(mocks.secrets.get(UID)).toMatchObject({ "totp.verifyAttempts": 0 });
  });

  it("starts a fresh budget once the lockout window has passed", async () => {
    mocks.secrets.set(UID, {
      totp: {
        secret: "SECRET",
        backupCodes: ["hash-1"],
        verifyAttempts: 5,
        lastVerifyAttemptAt: Date.now() - 16 * 60 * 1000,
      },
    });
    mocks.verifyTotp.mockReturnValue(false);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "000000" }))
    ).rejects.toThrow("MFA_REQUIRED");

    // One, not six: carrying the spent count forward would leave the next single
    // failure at or above the maximum, so an expired window would mean one try
    // per 15 minutes rather than five.
    expect(mocks.secrets.get(UID)).toMatchObject({ "totp.verifyAttempts": 1 });
  });

  it("still accepts a backup code while TOTP is locked", async () => {
    spendBudget(5);
    mocks.verifyBackupCode.mockReturnValue(0);

    await expect(
      requireAdmin(bearer({ "x-mfa-backup": "abcd-efgh" }))
    ).resolves.toMatchObject({ mfaVerified: true });
  });

  it("still honours a verified session while TOTP is locked", async () => {
    spendBudget(5);
    mocks.getMfaSession.mockReturnValue({
      uid: UID,
      expiresAt: Date.now() + 60_000,
    });

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "123456" }))
    ).resolves.toMatchObject({ mfaVerified: true });
  });

  it("does not spend the budget when TOTP is not enrolled", async () => {
    mocks.users.set(UID, adminUser({ mfa: {} }));
    mocks.secrets.clear();
    mocks.getUser.mockResolvedValue({
      multiFactor: { enrolledFactors: [{ factorId: "phone" }] },
    });
    mocks.verifyTotp.mockReturnValue(false);

    await expect(
      requireAdmin(bearer({ "x-mfa-totp": "000000" }))
    ).rejects.toThrow("MFA_REQUIRED");

    // The decoy secret can never grant access, so counting against it would only
    // let a hidden-factor probe burn an account's budget.
    expect(mocks.updates).toEqual([]);
    expect(mocks.secrets.get(UID)).toBeUndefined();
  });
});

describe("getAdminAuthError", () => {
  it.each([
    ["AUTHENTICATION_REQUIRED", 401, "Authentication required."],
    ["INVALID_AUTHENTICATION", 401, "Invalid authentication."],
    ["USER_PROFILE_NOT_FOUND", 403, "User profile not found."],
    ["ADMIN_ACCESS_REQUIRED", 403, "Administrator access required."],
    ["MFA_REQUIRED", 401, "Multi-factor authentication required."],
    ["MFA_LOCKED", 429, "Too many incorrect codes"],
    ["APP_CHECK_FAILED", 401, "App verification failed."],
    ["EMAIL_VERIFICATION_REQUIRED", 403, "verify your email"],
    ["MFA_SETUP_REQUIRED", 403, "Multi-factor authentication is required"],
    ["ACCOUNT_DISABLED", 403, "no longer allowed"],
    ["ACCOUNT_SUSPENDED", 403, "no longer allowed"],
    ["ACCOUNT_BANNED", 403, "no longer allowed"],
    ["ACCOUNT_DELETED", 403, "no longer allowed"],
  ])("maps %s to %i", (message, status, error) => {
    const result = getAdminAuthError(new Error(message));

    expect(result.status).toBe(status);
    expect(result.error).toContain(error);
    // The refusal code is the client's only non-text signal: `MFA_REQUIRED`
    // means "retry after verifying"; every other code will not improve.
    expect(result.code).toBe(message);
  });

  it("falls back to 500 for unknown errors and non-errors", () => {
    expect(getAdminAuthError(new Error("boom"))).toEqual({
      status: 500,
      error: "Unable to verify administrator access.",
      code: "ADMIN_AUTH_FAILED",
    });
    expect(getAdminAuthError("boom")).toEqual({
      status: 500,
      error: "Unable to verify administrator access.",
      code: "ADMIN_AUTH_FAILED",
    });
  });
});
