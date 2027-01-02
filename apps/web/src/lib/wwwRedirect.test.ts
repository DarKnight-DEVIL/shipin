import { describe, expect, it } from "vitest";

import { canonicalWwwRedirect } from "./wwwRedirect";

describe("canonicalWwwRedirect", () => {
  it("redirects www to the apex with the same path and query", () => {
    const response = canonicalWwwRedirect(
      new Request("https://www.ship-in.tech/pricing?plan=basic")
    );

    expect(response).not.toBeNull();
    expect(response?.status).toBe(308);
    expect(response?.headers.get("location")).toBe(
      "https://ship-in.tech/pricing?plan=basic"
    );
  });

  it("sends an http www request to https on the apex", () => {
    const response = canonicalWwwRedirect(
      new Request("http://www.ship-in.tech/login")
    );

    expect(response?.status).toBe(308);
    expect(response?.headers.get("location")).toBe(
      "https://ship-in.tech/login"
    );
  });

  it("matches the www host case-insensitively", () => {
    const response = canonicalWwwRedirect(
      new Request("https://WWW.SHIP-IN.TECH/")
    );

    expect(response?.headers.get("location")).toBe("https://ship-in.tech/");
  });

  it("leaves the apex and every other host untouched", () => {
    for (const url of [
      "https://ship-in.tech/",
      "https://shipin-web.contact-shipin.workers.dev/",
      "http://localhost:3000/",
      "https://other.example/",
    ]) {
      expect(canonicalWwwRedirect(new Request(url))).toBeNull();
    }
  });
});
