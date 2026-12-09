/**
 * The authorization matrix: one suite that ties the route tree, the proxy
 * classification, the central policy table and the human-readable document
 * together, so none of them can drift.
 *
 * The semantic source of truth is `src/config/policy.ts` — the `POLICY` table
 * and the `can()` oracle (`policy.test.ts` pins the table to the route
 * manifest; `policy.behavior.test.ts` proves the 401/403/404 contract against
 * real handlers). This suite adds what those cannot see:
 *
 *   - the **edge layer**: the real proxy is probed for every classified
 *     entry, so anonymous → 401 and public → pass-through hold for the whole
 *     matrix, not just spot routes;
 *   - **handler invariants**: an admin-classified source must reference
 *     `requireAdmin`/`verifyCronRequest`, a customer-classified source must
 *     authenticate;
 *   - a **prefix-widening guard**: a `public` classification can never
 *     widen access to a non-public route;
 *   - the **document**: `docs/permissions.md` is generated from the same
 *     inputs, so the human-readable matrix cannot drift from the code.
 *
 * Regenerate the doc with
 * `UPDATE_PERMISSIONS_DOC=1 npx vitest run src/config/permissions.test.ts`;
 * a hand edit or an unregenerated route fails the sync test.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import fs from "node:fs";
import path from "node:path";

import { ROUTE_AUTH_CLASSIFICATION, classifyRoute } from "./routeAuth";
import { policyFor } from "./policy";

// The edge probe below runs the real proxy, so its collaborators are mocked
// exactly as proxy.test.ts does: limiters allow, security headers static,
// origins allowed.
const state = vi.hoisted(() => ({
  allow: {
    record: vi
      .fn()
      .mockResolvedValue({ ok: true, limit: 100, remaining: 99, reset: 0 }),
  },
}));

vi.mock("@/lib/rateLimiter", () => ({
  webRateLimiter: state.allow,
  apiRateLimiter: state.allow,
  authEntryRateLimiter: state.allow,
  strictRateLimiter: state.allow,
  isRateLimited: (result: { ok: boolean }) => !result.ok,
  addRateLimitHeaders: () => {},
}));

vi.mock("@/lib/securityHeaders", () => ({
  SECURITY_HEADERS: {
    "Content-Security-Policy": "default-src self",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  },
  getProductionCSP: () => "default-src self",
  getDevCSP: () => "default-src self 'unsafe-eval'",
}));

vi.mock("@/lib/cors", () => ({
  isAllowedOrigin: () => true,
  getCorsHeaders: () => ({ "Access-Control-Allow-Origin": "*" }),
}));

import proxy from "../proxy";

const API_DIR = path.resolve(__dirname, "../app/api");
const DOC_PATH = path.resolve(__dirname, "../../../../docs/permissions.md");

interface RouteFile {
  /** URL path, e.g. /api/requests/[requestId]/quote */
  url: string;
  /** Filesystem path relative to src/app/api, for reading the source. */
  file: string;
}

function collectRoutes(): RouteFile[] {
  const out: RouteFile[] = [];
  const walk = (dir: string, urlPrefix: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const url = `${urlPrefix}/${entry.name}`;
      if (entry.isDirectory()) walk(full, url);
      else if (entry.name === "route.ts")
        out.push({ url: urlPrefix, file: path.relative(API_DIR, full) });
    }
  };
  walk(API_DIR, "/api");
  return out.sort((a, b) => a.url.localeCompare(b.url));
}

function readRouteSource(route: RouteFile): string {
  return fs.readFileSync(path.join(API_DIR, route.file), "utf8");
}

function buildMatrixDoc(routes: RouteFile[]): string {
  const lines: string[] = [];
  lines.push("# API permissions matrix");
  lines.push("");
  lines.push(
    "Generated from `src/config/policy.ts` (the central policy table),"
  );
  lines.push(
    "`src/config/routeAuth.ts` (edge classification) and the route tree by"
  );
  lines.push(
    "`src/config/permissions.test.ts`. **Do not edit by hand** — regenerate with"
  );
  lines.push(
    "`UPDATE_PERMISSIONS_DOC=1 npx vitest run src/config/permissions.test.ts`; a hand"
  );
  lines.push("edit or an unregenerated route fails the sync test.");
  lines.push("");
  lines.push("## The vocabulary");
  lines.push("");
  lines.push(
    "Policy audiences (from `policy.ts`) say the minimum strength of caller the"
  );
  lines.push(
    "handler accepts; the edge classification says what the proxy checks:"
  );
  lines.push("");
  lines.push("| Policy audience | Edge class | Handler | Typical caller |");
  lines.push("| --- | --- | --- | --- |");
  lines.push(
    "| `public` | `public` | own contract (HMAC, signed token, bounded body) | anyone, GitHub Actions cron, browser pre-session |"
  );
  lines.push(
    "| `machine` | `public` | cron HMAC (`verifyCronRequest`) | GitHub Actions schedule only — no role can reach it |"
  );
  lines.push(
    "| `customer` | `customer` | `requireAuth*` verifies token + verified email | signed-in customer |"
  );
  lines.push(
    "| `admin` | `admin` | `requireAdmin` verifies role + MFA | operator |"
  );
  lines.push("");
  lines.push("## Enforcement layers");
  lines.push("");
  lines.push(
    "1. **Edge proxy** — classifies every request; anonymous callers on"
  );
  lines.push(
    "   customer/admin routes get 401, unclassified routes fail closed with 500"
  );
  lines.push("   in production. Presence only: role checks are downstream.");
  lines.push(
    "2. **Handler** — `requireAuth*` / `requireAdmin` verify what the proxy"
  );
  lines.push("   cannot (signature validity, role, MFA).");
  lines.push(
    "3. **Ownership scoping** — decided by `can()` from the policy table"
  );
  lines.push(
    "   through `deniedByPolicy` (`src/lib/policyGuard.ts`), the load-bearing"
  );
  lines.push(
    "   bridge handlers delegate decisions to: `self` routes match the document's"
  );
  lines.push(
    "   owner against the caller's uid and answer **404** (never 403) on a"
  );
  lines.push(
    "   foreign id, so existence is not disclosed; `self-or-staff` lets an"
  );
  lines.push("   admin read staff-visible resources; `any` is operator-side.");
  lines.push("");
  lines.push(
    "Machine routes under the admin prefix authenticate themselves with a"
  );
  lines.push(
    "timestamp + HMAC signed with CRON_SECRET (verifyCronRequest); the proxy"
  );
  lines.push("still rate-limits them.");
  lines.push("");
  lines.push("## Matrix");
  lines.push("");
  lines.push("| Route | Audience | Edge | Ownership | Note |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const route of routes) {
    const entry = policyFor(route.url);
    if (!entry) {
      throw new Error(
        `${route.url} has no POLICY entry — add one in src/config/policy.ts`
      );
    }
    const cls = classifyRoute(route.url);
    const note = entry.note ?? "";
    lines.push(
      `| \`${route.url}\` | ${entry.audience} | ${cls} | ${entry.ownership} | ${note} |`
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

beforeEach(() => {
  state.allow.record.mockClear();
});

describe("authorization matrix", () => {
  const routes = collectRoutes();

  it("finds the route tree the classification table claims to cover", () => {
    expect(routes.length).toBeGreaterThan(50);
  });

  it("docs/permissions.md matches the generated matrix (drift is visible)", () => {
    const doc = buildMatrixDoc(routes);
    if (process.env.UPDATE_PERMISSIONS_DOC) {
      fs.writeFileSync(DOC_PATH, doc);
    }
    // Git may check the doc out with CRLF on Windows; compare against LF like
    // apiDocs.test.ts does, so the check tests content, not checkout settings.
    expect(fs.readFileSync(DOC_PATH, "utf8").replace(/\r\n/g, "\n")).toBe(doc);
  });

  it("every route has a POLICY entry — generation fails otherwise", () => {
    for (const route of routes) {
      expect(policyFor(route.url), route.url).toBeDefined();
    }
  });

  it("classifies every route — none inherits a public prefix by accident", () => {
    for (const route of routes) {
      const cls = classifyRoute(route.url);
      expect(cls).not.toBe("unclassified");
      // The proxy rejects anonymous callers on customer/admin routes; a route
      // that inherited "public" from a prefix would silently skip that.
      if (cls === "public") {
        const entry = Object.keys(ROUTE_AUTH_CLASSIFICATION).find(
          (p) => route.url === p || route.url.startsWith(`${p}/`)
        );
        expect(entry).toBeDefined();
      }
    }
  });

  it("a public entry never widens access to a non-public route", () => {
    const publicEntries = Object.entries(ROUTE_AUTH_CLASSIFICATION)
      .filter(([, cls]) => cls === "public")
      .map(([p]) => p);

    for (const route of routes) {
      const coveringPublic = publicEntries.find(
        (p) => route.url === p || route.url.startsWith(`${p}/`)
      );
      if (coveringPublic) {
        expect(classifyRoute(route.url)).toBe("public");
      }
    }
  });

  it("admin-classified handlers enforce requireAdmin or the cron HMAC", () => {
    for (const route of routes) {
      if (classifyRoute(route.url) !== "admin") continue;
      const src = readRouteSource(route);
      expect(
        /requireAdmin|verifyCronRequest/.test(src),
        `${route.url} is classified admin but its handler has no requireAdmin/verifyCronRequest`
      ).toBe(true);
    }
  });

  it("customer-classified handlers perform their own authentication", () => {
    for (const route of routes) {
      if (classifyRoute(route.url) !== "customer") continue;
      const src = readRouteSource(route);
      expect(
        /requireAuth|verifyIdToken/.test(src),
        `${route.url} is classified customer but its handler never authenticates`
      ).toBe(true);
    }
  });

  it("a parameterized customer route never waives ownership", () => {
    for (const route of routes) {
      const entry = policyFor(route.url);
      if (!entry || entry.audience !== "customer") continue;
      if (!route.url.includes("[")) continue;
      expect(
        ["self", "self-or-staff"],
        `${route.url} names a document but the policy waives ownership`
      ).toContain(entry.ownership);
    }
  });

  it("a handler delegating to the policy guard names its own route template", () => {
    for (const route of routes) {
      const src = readRouteSource(route);
      if (!src.includes("deniedByPolicy")) continue;
      expect(
        src.includes(route.url),
        `${route.url} calls deniedByPolicy with a foreign template`
      ).toBe(true);
    }
  });

  describe("edge probe: the proxy enforces the matrix for every route", () => {
    const probe = (url: string, auth?: string) =>
      proxy(
        new NextRequest(`https://shipin.test${url}`, {
          headers: {
            ...(auth ? { authorization: auth } : {}),
            "x-vercel-forwarded-for": "203.0.113.7",
          },
        })
      );

    for (const [entry, cls] of Object.entries(ROUTE_AUTH_CLASSIFICATION)) {
      if (cls !== "customer" && cls !== "admin") continue;

      it(`anonymous on ${entry} (${cls}) -> 401`, async () => {
        const response = await probe(entry);
        expect(response.status).toBe(401);
        const body = await response.json();
        expect(body.code).toBe("AUTHENTICATION_REQUIRED");
      });

      it(`bearer token passes the edge on ${entry} (role checks are downstream)`, async () => {
        const response = await probe(entry, "Bearer probe-token");
        // The proxy only checks presence; the handler does the rest. Anything
        // but the edge's own 401 means the request was allowed through.
        expect(response.status).not.toBe(401);
      });
    }

    for (const [entry, cls] of Object.entries(ROUTE_AUTH_CLASSIFICATION)) {
      if (cls !== "public") continue;

      it(`anonymous on ${entry} (public) passes the edge`, async () => {
        const response = await probe(entry);
        expect(response.headers.get("x-middleware-next")).toBe("1");
      });
    }
  });
});
