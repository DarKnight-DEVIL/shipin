import { describe, expect, it } from "vitest";

import robots from "./robots";

/**
 * The file is public and is read by scanners as a list of interesting paths.
 * Disallowing a private area there does not protect it - the server-side gate
 * does - so nothing private should be named here at all.
 */
describe("robots.txt", () => {
  it("does not publish the private areas it protects", () => {
    const published = JSON.stringify(robots());

    for (const path of [
      "/admin",
      "/dashboard",
      "/requests",
      "/wallet",
      "/settings",
    ]) {
      expect(published).not.toContain(path);
    }
  });

  it("keeps the public site crawlable and points at the sitemap", () => {
    const output = robots();

    expect(JSON.stringify(output.rules)).toContain('"allow":"/"');
    expect(output.sitemap).toContain("/sitemap.xml");
  });
});
