import { describe, expect, it } from "vitest";

import { SITE_URL_FALLBACK, resolveSiteUrl } from "@shipin/config";

describe("resolveSiteUrl", () => {
  it("uses the configured origin", () => {
    expect(resolveSiteUrl("https://staging.shipin.app")).toBe(
      "https://staging.shipin.app"
    );
  });

  it("normalises a trailing slash and ignores a path", () => {
    expect(resolveSiteUrl("https://staging.shipin.app/some/page/")).toBe(
      "https://staging.shipin.app"
    );
  });

  it("keeps a loopback port for local previews", () => {
    expect(resolveSiteUrl("http://localhost:3000")).toBe(
      "http://localhost:3000"
    );
  });

  it("falls back when the variable is unset, blank or unparseable", () => {
    for (const value of [undefined, "", "   ", "not a url"]) {
      expect(resolveSiteUrl(value)).toBe(SITE_URL_FALLBACK);
    }
  });

  it("falls back to the production custom domain", () => {
    // The app is served from the ship-in.tech custom domain on the Worker; a
    // fallback anywhere else would put canonicals, sitemaps and OG URLs on the
    // wrong host.
    expect(SITE_URL_FALLBACK).toBe("https://ship-in.tech");
  });
});
