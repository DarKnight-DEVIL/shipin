import { describe, expect, it } from "vitest";

import {
  corsVerdict,
  isPlaceholderR2AccountId,
  preflightRequest,
  suggestedRule,
} from "./r2Cors.mjs";

const ORIGIN = "https://shipin.example.com";

function headers(entries: Record<string, string>): Headers {
  return new Headers(entries);
}

const allowAll = (extra: Record<string, string> = {}) =>
  headers({
    "access-control-allow-origin": ORIGIN,
    "access-control-allow-methods": "PUT",
    "access-control-allow-headers": "content-type",
    ...extra,
  });

describe("preflightRequest", () => {
  it("asks for a PUT with Content-Type from the site origin", () => {
    const { url, init } = preflightRequest({
      accountId: "acct-1",
      bucket: "shipin-bucket",
      origin: ORIGIN,
    });

    expect(url).toBe(
      "https://acct-1.r2.cloudflarestorage.com/shipin-bucket/inspection/probe/probe.mp4"
    );
    expect(init.method).toBe("OPTIONS");
    expect(init.headers).toEqual({
      Origin: ORIGIN,
      "Access-Control-Request-Method": "PUT",
      "Access-Control-Request-Headers": "content-type",
    });
  });
});

describe("corsVerdict", () => {
  it("passes when the origin, PUT and Content-Type are all allowed", () => {
    expect(
      corsVerdict({ status: 204, headers: allowAll(), origin: ORIGIN })
    ).toEqual({
      ok: true,
      reason: "the preflight allows PUT with Content-Type",
    });
  });

  it("accepts a wildcard origin", () => {
    const verdict = corsVerdict({
      status: 204,
      headers: headers({
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "PUT",
      }),
      origin: ORIGIN,
    });

    expect(verdict.ok).toBe(true);
  });

  it("fails when the bucket sends no CORS headers at all", () => {
    const verdict = corsVerdict({
      status: 200,
      headers: headers({}),
      origin: ORIGIN,
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("no access-control-allow-origin");
  });

  it("explains a 403 the way a missing rule looks", () => {
    const verdict = corsVerdict({
      status: 403,
      headers: headers({}),
      origin: ORIGIN,
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("403");
  });

  it("fails when the rule allows a different origin", () => {
    const verdict = corsVerdict({
      status: 204,
      headers: headers({
        "access-control-allow-origin": "http://localhost:3000",
        "access-control-allow-methods": "PUT",
      }),
      origin: ORIGIN,
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("http://localhost:3000");
    expect(verdict.reason).toContain(ORIGIN);
  });

  it("fails when PUT is not an allowed method", () => {
    const verdict = corsVerdict({
      status: 204,
      headers: allowAll({ "access-control-allow-methods": "GET, HEAD" }),
      origin: ORIGIN,
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("PUT is not in");
  });

  it("fails when Content-Type is not an allowed header", () => {
    const verdict = corsVerdict({
      status: 204,
      headers: allowAll({ "access-control-allow-headers": "x-requested-with" }),
      origin: ORIGIN,
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("Content-Type is not in");
  });
});

describe("suggestedRule", () => {
  it("is a rule naming the origin, PUT and Content-Type", () => {
    const rule = suggestedRule(ORIGIN);
    const parsed = JSON.parse(rule) as Array<Record<string, unknown>>;

    expect(parsed).toEqual([
      {
        AllowedOrigins: [ORIGIN],
        AllowedMethods: ["PUT"],
        AllowedHeaders: ["Content-Type"],
        MaxAgeSeconds: 3600,
      },
    ]);
  });
});

describe("isPlaceholderR2AccountId", () => {
  it("accepts a 32-char hex Cloudflare account id", () => {
    expect(isPlaceholderR2AccountId("a".repeat(32))).toBe(false);
    expect(isPlaceholderR2AccountId("0123456789ABCDEF0123456789abcdef")).toBe(
      false
    );
  });

  it("rejects the smoke-fixture placeholders", () => {
    expect(isPlaceholderR2AccountId("smoke-account-id")).toBe(true);
    expect(isPlaceholderR2AccountId("smoke-account")).toBe(true);
  });

  it("rejects non-hex and wrong-length values", () => {
    expect(isPlaceholderR2AccountId("")).toBe(true);
    expect(isPlaceholderR2AccountId("z".repeat(32))).toBe(true);
    expect(isPlaceholderR2AccountId("a".repeat(31))).toBe(true);
    expect(isPlaceholderR2AccountId("a".repeat(33))).toBe(true);
    expect(
      isPlaceholderR2AccountId("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
    ).toBe(true);
  });
});
