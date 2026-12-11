// @vitest-environment node

/**
 * The static CSP injector.
 *
 * Three things are load-bearing here and none is obvious from the code:
 *
 *   1. The host allowlist in `inject-static-csp.mjs` is a copy of the one in
 *      `securityHeaders.ts`, because the injector runs in plain Node after the build
 *      while the real policy is TypeScript. A copy that drifts means every
 *      prerendered page silently narrows away a host the app needs - PayPal or
 *      reCAPTCHA stops loading, and nothing fails until a browser tries.
 *
 *   2. The PayPal exemptions are a second copy of the same kind, and the dangerous
 *      direction is a page that loads the PayPal SDK but is NOT exempt: its inline
 *      bootstrap is then refused at runtime. That is not hypothetical - it was
 *      measured on /wallet/topup before this list existed.
 *
 *   3. The hashes must describe the scripts on that page and nothing else. Too few
 *      and the page is bricked; too many and the policy claims to allow content that
 *      is not there.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { PAYPAL_SCRIPT_ROUTES } from "@/config/paypalScriptRoutes";

import { getProductionCSP } from "./securityHeaders";

import {
  strictScriptSrc,
  verifyBuild,
} from "../../scripts/inject-static-csp.mjs";

const injectorSource = readFileSync(
  path.resolve(__dirname, "../../scripts/inject-static-csp.mjs"),
  "utf8"
);

/** Reads the array the injector keeps its own copy of. */
function injectorList(name: string): string[] {
  const match = injectorSource.match(
    new RegExp(`const ${name} = (\\[[\\s\\S]*?\\]);`)
  );
  if (!match) throw new Error(`${name} not found in the injector`);

  return JSON.parse(match[1].replace(/'/g, '"').replace(/,\s*\]/g, "]"));
}

describe("strictScriptSrc", () => {
  it("carries the same hosts the app sends, so nothing is narrowed away", () => {
    const fromApp = (getProductionCSP().match(/script-src ([^;]+);/) ?? [])[1]
      .split(/\s+/)
      .filter((source) => source && source !== "'unsafe-inline'")
      .sort();

    const fromInjector = strictScriptSrc([])
      .replace("script-src ", "")
      .split(/\s+/)
      .sort();

    expect(fromInjector).toEqual(fromApp);
  });

  it("drops 'unsafe-inline' and allows exactly the given hashes", () => {
    const policy = strictScriptSrc(["AAA=", "BBB="]);

    expect(policy).not.toContain("'unsafe-inline'");
    expect(policy).toContain("'sha256-AAA='");
    expect(policy).toContain("'sha256-BBB='");
    expect(policy).not.toContain("'nonce-");
  });
});

describe("public/_headers", () => {
  const headersFile = readFileSync(
    path.resolve(__dirname, "..", "..", "public", "_headers"),
    "utf8"
  );

  function headerValue(name: string): string | undefined {
    const match = headersFile.match(new RegExp(`^\\s{2}${name}: (.*)$`, "m"));
    return match?.[1]?.trim();
  }

  it("carries the production CSP verbatim, so the asset policy cannot drift", () => {
    // Prerendered pages are served from the assets directory on Cloudflare,
    // where proxy.ts never runs — the injected meta CSP (script-src only)
    // becomes the page's only policy and blob: workers fall back to
    // script-src and break. public/_headers re-applies the full production
    // CSP; if getProductionCSP() changes and this copy does not, the edge
    // policy silently narrows. The browser intersects header and meta, so
    // script-src stays strict while worker-src blob: survives.
    expect(headerValue("Content-Security-Policy")).toBe(getProductionCSP());
  });

  it("mirrors the SECURITY_HEADERS proxy.ts sets on dynamic responses", () => {
    expect(headerValue("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(headerValue("X-Frame-Options")).toBe("DENY");
    expect(headerValue("X-Content-Type-Options")).toBe("nosniff");
    expect(headerValue("X-XSS-Protection")).toBe("0");
    expect(headerValue("Strict-Transport-Security")).toBe(
      "max-age=31536000; includeSubDomains; preload"
    );
  });

  it("restates the /_next/static cache contract next.config headers() sets", () => {
    const staticBlock = headersFile
      .slice(headersFile.indexOf("/_next/static/*"))
      .trim();
    expect(staticBlock).toContain(
      "Cache-Control: public, max-age=31536000, immutable"
    );
  });
});

describe("PayPal script-src exemptions", () => {
  it("matches the injector's copy", () => {
    expect(injectorList("PAYPAL_ROUTES")).toEqual([...PAYPAL_SCRIPT_ROUTES]);
  });

  it("covers every page that loads the PayPal SDK", () => {
    // A page importing the provider (or the checkout that wraps it) lets the SDK
    // inject an inline script, so it cannot be on the strict policy.
    const appDir = path.resolve(__dirname, "..", "app");
    const pages: string[] = [];

    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (entry === "page.tsx") pages.push(full);
      }
    };
    walk(appDir);

    const withPayPal = pages
      .filter((file) =>
        /from "@\/components\/(PayPalProvider|payment\/PayPalCheckout)"/.test(
          readFileSync(file, "utf8")
        )
      )
      .map(
        (file) =>
          `/${path
            .relative(appDir, file)
            .replace(/\\/g, "/")
            .replace(/^\([^)]+\)\//, "")
            .replace(/\/page\.tsx$/, "")}`
      )
      .sort();

    const exempt = new Set(PAYPAL_SCRIPT_ROUTES);

    expect(
      withPayPal.filter((route) => !exempt.has(route)),
      "these pages load the PayPal SDK but are on the strict policy, whose meta blocks the SDK's inline bootstrap"
    ).toEqual([]);
  });
});

describe("verifyBuild — the post-build audit", () => {
  /**
   * The injection pass verifies each page it writes, but it cannot catch its
   * own absence: a build that never ran it (a dropped chain entry, a broken
   * step) ships prerendered HTML under the permissive header floor. CI runs
   * `inject-static-csp.mjs --verify` after `npm run build` to catch exactly
   * that, and these tests pin the audit's verdicts on fixture files.
   *
   * Fixtures live under `.next/` (gitignored build output) because routeFor
   * resolves a page's route relative to the build dir — the PayPal exemption
   * needs the `app` anchor in the path to be recognised.
   */
  const META_MARKER = 'http-equiv="Content-Security-Policy"';

  const metaFor = (scriptBody: string): string => {
    const hash = createHash("sha256").update(scriptBody).digest("base64");
    const policy = `${strictScriptSrc([hash])}; script-src-attr 'none'`;
    return `<meta ${META_MARKER} content="${policy.replace(/"/g, "&quot;")}">`;
  };

  let fixtureDirs: string[] = [];

  const page = (route: string, html: string): string => {
    const file = path.join(fixtureRoot(), route);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, html);
    return file;
  };

  // A unique parent per test so parallel workers never share state.
  const fixtureRoot = (): string => {
    const dir = path.join(
      path.resolve(__dirname, "../../.next"),
      `__csp_verify_fixture_${process.pid}_${Math.random().toString(36).slice(2)}__`,
      "server",
      "app"
    );
    // Record the unique fixture directory itself — two levels up from `app`,
    // NOT three: a third `..` resolves to `.next` and the cleanup would delete
    // the whole build output after every test in this block.
    fixtureDirs.push(path.resolve(dir, "..", ".."));
    return dir;
  };

  afterEach(() => {
    for (const dir of fixtureDirs)
      rmSync(dir, { recursive: true, force: true });
    fixtureDirs = [];
  });

  it("reports a document with no meta — the skipped-injector scenario", () => {
    const file = page(
      "pricing.html",
      "<html><head></head><body><script>console.log(1)</script></body></html>"
    );

    const { problems, checked } = verifyBuild([file]);

    expect(checked).toBe(1);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("no meta tag");
  });

  it("accepts a page whose meta covers its inline scripts", () => {
    const script = "console.log('hydrated')";
    const file = page(
      "pricing.html",
      `<html><head>${metaFor(script)}</head><body><script>${script}</script></body></html>`
    );

    const { problems, checked } = verifyBuild([file]);

    expect(checked).toBe(1);
    expect(problems).toEqual([]);
  });

  it("reports a PayPal-exempt page that carries a strict meta", () => {
    const script = "console.log('sdk')";
    // The PayPal SDK's inline bootstrap cannot be hashed, so a meta on these
    // pages would block the SDK at runtime — the inverse failure.
    const file = page(
      "payment/[id].html",
      `<html><head>${metaFor(script)}</head><body></body></html>`
    );

    const { problems, paypal } = verifyBuild([file]);

    expect(paypal).toBe(1);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("PayPal-exempt");
  });

  it("leaves non-documents alone", () => {
    const file = page("googled7c8.html", "<html>verification file</html>");

    const { problems, skipped } = verifyBuild([file]);

    expect(skipped).toBe(1);
    expect(problems).toEqual([]);
  });

  it("fails when the build output has no prerendered HTML at all", () => {
    // The injection pass warns and continues here (it cannot fix it); the
    // audit fails, because a deploy with no prerendered pages is not what the
    // pipeline built and the hardening silently does not exist.
    const { problems, checked } = verifyBuild([]);

    expect(checked).toBe(0);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("no prerendered HTML");
  });
});
