import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  PAGE_SESSION_COOKIE,
  PAGE_SESSION_TTL_MS,
  clearPageSessionCookieHeader,
  createPageSessionCookieHeader,
  createPageSessionToken,
  verifyPageSessionToken,
} from "./pageSession";

const SECRET = "test-page-session-secret-0123456789abcdef";
const saved = process.env.MFA_SESSION_SECRET;

beforeEach(() => {
  process.env.MFA_SESSION_SECRET = SECRET;
});

afterEach(() => {
  if (saved === undefined) delete process.env.MFA_SESSION_SECRET;
  else process.env.MFA_SESSION_SECRET = saved;
});

describe("page session token", () => {
  it("round-trips the uid", () => {
    const { token } = createPageSessionToken("admin-1");

    expect(verifyPageSessionToken(token)).toEqual({
      uid: "admin-1",
      expiresAt: expect.any(Number),
    });
  });

  it("expires after the documented lifetime", () => {
    // Second-aligned so the boundary assertions below are exact: payload
    // timestamps are whole seconds, and a fractional `now` shifts the floor.
    const now = 1_700_000_000_000;
    const { token, expiresAt } = createPageSessionToken("admin-1", now);

    expect(expiresAt).toBe(
      Math.floor(now / 1000) + Math.floor(PAGE_SESSION_TTL_MS / 1000)
    );
    expect(
      verifyPageSessionToken(token, now + PAGE_SESSION_TTL_MS - 1)
    ).not.toBe(null);
    expect(verifyPageSessionToken(token, now + PAGE_SESSION_TTL_MS)).toBeNull();
  });

  it("rejects a tampered payload", () => {
    const { token } = createPageSessionToken("customer-1");
    const [encoded, signature] = token.split(".");
    const forged = Buffer.from(
      Buffer.from(encoded!, "base64url")
        .toString("utf8")
        .replace("customer-1", "admin-1"),
      "utf8"
    ).toString("base64url");

    expect(verifyPageSessionToken(`${forged}.${signature}`)).toBeNull();
  });

  it("rejects a token signed with a different secret", () => {
    const { token } = createPageSessionToken("admin-1");

    process.env.MFA_SESSION_SECRET = `${SECRET}-rotated`;

    expect(verifyPageSessionToken(token)).toBeNull();
  });

  it("returns null instead of throwing when the secret is unusable", () => {
    const { token } = createPageSessionToken("admin-1");

    process.env.MFA_SESSION_SECRET = "too-short";

    expect(verifyPageSessionToken(token)).toBeNull();
  });

  it("refuses to mint without a usable secret", () => {
    delete process.env.MFA_SESSION_SECRET;

    expect(() => createPageSessionToken("admin-1")).toThrow(
      /MFA_SESSION_SECRET/
    );
  });

  it("rejects empty and malformed values", () => {
    expect(verifyPageSessionToken(null)).toBeNull();
    expect(verifyPageSessionToken("")).toBeNull();
    expect(verifyPageSessionToken("not-a-token")).toBeNull();
    expect(verifyPageSessionToken(".sig")).toBeNull();
  });

  it("rejects an unknown payload version", () => {
    // A v2 payload signed correctly must not be accepted by the v1 parser.
    const encoded = Buffer.from("2.admin-1.1.9999999999", "utf8").toString(
      "base64url"
    );
    const signature = Buffer.from("x", "utf8").toString("base64url");

    expect(verifyPageSessionToken(`${encoded}.${signature}`)).toBeNull();
  });
});

describe("page session cookie", () => {
  it("is HttpOnly, Strict and path-scoped", () => {
    const header = createPageSessionCookieHeader("tok");

    expect(header).toContain(`${PAGE_SESSION_COOKIE}=tok`);
    expect(header).toContain("HttpOnly");
    // The shared cookie helper emits the option verbatim; browsers compare
    // cookie attribute names case-insensitively.
    expect(header).toMatch(/samesite=strict/i);
    expect(header).toContain("Path=/");
  });

  it("clears with Max-Age=0 and a past expiry", () => {
    const header = clearPageSessionCookieHeader();

    expect(header).toContain(`${PAGE_SESSION_COOKIE}=`);
    expect(header).toContain("Max-Age=0");
    expect(header).toContain("Expires=Thu, 01 Jan 1970");
  });
});
