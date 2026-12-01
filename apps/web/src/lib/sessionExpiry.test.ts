import { describe, expect, it } from "vitest";

import { isSessionExpiry } from "./sessionExpiry";

describe("isSessionExpiry", () => {
  it("treats a plain 401 as an expired sign-in", () => {
    expect(isSessionExpiry(401, "UNAUTHENTICATED")).toBe(true);
    expect(isSessionExpiry(401, "TOKEN_EXPIRED")).toBe(true);
  });

  it("leaves 401s with their own fix to that handler", () => {
    expect(isSessionExpiry(401, "MFA_REQUIRED")).toBe(false);
    expect(isSessionExpiry(401, "MFA_SETUP_REQUIRED")).toBe(false);
    expect(isSessionExpiry(401, "APP_CHECK_FAILED")).toBe(false);
    expect(isSessionExpiry(401, "EMAIL_VERIFICATION_REQUIRED")).toBe(false);
    expect(isSessionExpiry(401, "USER_PROFILE_NOT_FOUND")).toBe(false);
  });

  it("does not treat authorization or server failures as expiry", () => {
    expect(isSessionExpiry(403, "FORBIDDEN")).toBe(false);
    expect(isSessionExpiry(500, "INTERNAL")).toBe(false);
  });
});
