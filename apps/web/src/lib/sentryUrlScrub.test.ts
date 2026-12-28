/**
 * Tests for the URL scrubber shared by the client, server and edge Sentry
 * configs. The contract: credential-shaped query parameters lose their value
 * (kept as [redacted]), everything else passes through byte-for-byte.
 */

import { describe, it, expect } from "vitest";

import { scrubUrl } from "./sentryUrlScrub";

describe("scrubUrl", () => {
  it("redacts a token parameter but keeps the parameter name visible", () => {
    expect(scrubUrl("/verify-email?oobCode=abc123&mode=verify")).toBe(
      "/verify-email?oobCode=%5Bredacted%5D&mode=verify"
    );
  });

  it("redacts by name case-insensitively", () => {
    expect(scrubUrl("/api/x?Token=secret-value")).toBe(
      "/api/x?Token=%5Bredacted%5D"
    );
  });

  it("redacts every credential-shaped parameter in one URL", () => {
    const result = scrubUrl(
      "/x?token=a&access_token=b&refresh_token=c&sig=d&password=e&apikey=f&session=g"
    );
    expect(result).not.toContain("a&");
    expect(result).not.toContain("b&");
    expect(result).toContain("token=%5Bredacted%5D");
    expect(result).toContain("password=%5Bredacted%5D");
  });

  it("leaves harmless parameters untouched", () => {
    expect(scrubUrl("/track/SHP-2026-000001?mode=detail")).toBe(
      "/track/SHP-2026-000001?mode=detail"
    );
  });

  it("leaves URLs without a query string untouched", () => {
    expect(scrubUrl("https://shipin.test/login")).toBe(
      "https://shipin.test/login"
    );
  });

  it("handles absolute URLs", () => {
    expect(
      scrubUrl("https://shipin.test/api/notifications/unsubscribe?token=xyz")
    ).toBe(
      "https://shipin.test/api/notifications/unsubscribe?token=%5Bredacted%5D"
    );
  });

  it("leaves URLs alone when no parameter matches", () => {
    expect(scrubUrl("/requests?status=purchased&page=2")).toBe(
      "/requests?status=purchased&page=2"
    );
  });

  it("redacts uid, api_key and id_token too", () => {
    const result = scrubUrl("/x?uid=user-1&api_key=abc&id_token=def&mode=1");
    expect(result).toBe(
      "/x?uid=%5Bredacted%5D&api_key=%5Bredacted%5D&id_token=%5Bredacted%5D&mode=1"
    );
  });

  it("keeps the fragment intact when the query is scrubbed", () => {
    expect(scrubUrl("/verify-email?oobCode=abc#section")).toBe(
      "/verify-email?oobCode=%5Bredacted%5D#section"
    );
  });
});
