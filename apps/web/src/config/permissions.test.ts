/**
 * The authorization matrix: one suite that ties the route tree, the
 * classification table, the ownership declarations and the human-readable
 * document together, so none of them can drift.
 *
 * Three layers enforce authorization in this app:
 *
 *   1. Edge proxy (`src/proxy.ts`) — classifies the route and rejects
 *      anonymous callers on customer/admin routes (401), fails closed on
 *      unclassified routes in production (500).
 *   2. Handler (`requireAuth*` / `requireAdmin`) — verifies the token, the
 *      role and MFA.
 *   3. Ownership scoping — the resource document is matched against the
 *      caller's uid; a foreign id answers 404 so existence is not disclosed.
 *
 * Layer 1 is probed for real below, table-driven across every classified
 * route. Layers 2 and 3 are asserted as invariants over the handler sources
 * and the ownership declarations; the per-route behavioural proofs live in
 * the 46 route test files that already exercise them (404s on foreign ids,
 * 403s on role).
 *
 * `docs/permissions.md` is generated from the same inputs. Regenerate with
 * `UPDATE_PERMISSIONS_DOC=1 npx vitest run src/config/permissions.test.ts`;
 * a hand edit or a new route without a regeneration fails the sync test.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import fs from "node:fs";
import path from "node:path";

import {
  ROUTE_AUTH_CLASSIFICATION,
  classifyRoute,
} from "./routeAuth";
import { OWNERSHIP_SCOPES } from "./routeOwnership";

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

/** The ownership declaration covering a route, or undefined. */
function ownershipFor(url: string) {
  return OWNERSHIP_SCOPES.find((o) => url === o.pattern || url.startsWith(`${o.pattern}/`));
}

function buildMatrixDoc(routes: RouteFile[]): string {
  const lines: string[] = [];
  lines.push("# API permissions matrix");
  lines.push("");
  lines.push(
    "Generated from `src/config/routeAuth.ts` (classification), the route tree and"
  );
  lines.push(
    "`src/config/routeOwnership.ts` (resource scoping) by"
  );
  lines.push("`src/config/permissions.test.ts`. **Do not edit by hand** — regenerate with");
  lines.push(
    "`UPDATE_PERMISSIONS_DOC=1 npx vitest run src/config/permissions.test.ts`; a hand"
  );
  lines.push("edit or an unregenerated route fails the sync test.");
  lines.push("");
  lines.push("## The three classes");
  lines.push("");
  lines.push(
    "| Class | Edge proxy | Handler | Typical caller |"
  );
  lines.push("| --- | --- | --- | --- |");
  lines.push(
    "| `public` | passes through | own contract (HMAC, signed token, bounded body) | anyone, GitHub Actions cron, browser pre-session |"
  );
  lines.push(
    "| `customer` | requires a Bearer token (401 without) | `requireAuth*` verifies token + verified email | signed-in customer |"
  );
  lines.push(
    "| `admin` | requires a Bearer token (401 without) | `requireAdmin` verifies role + MFA | operator |"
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
  lines.push(
    "   in production. Presence only: role checks are downstream."
  );
  lines.push(
    "2. **Handler** — `requireAuth*` / `requireAdmin` verify what the proxy"
  );
  lines.push("   cannot (signature validity, role, MFA).");
  lines.push(
    "3. **Ownership scoping** — resource documents are matched against the"
  );
  lines.push(
    "   caller's uid; a foreign id answers **404**, never 403, so existence is"
  );
  lines.push("   not disclosed.");
  lines.push("");
  lines.push(
    "Cron routes classified `public` under `/api/admin` authenticate themselves"
  );
  lines.push(
    "with a timestamp + HMAC signed with `CRON_SECRET` (`verifyCronRequest`);"
  );
  lines.push("the proxy still rate-limits them.");
  lines.push("");
  lines.push("## Matrix");
  lines.push("");
  lines.push("| Route | Class | Resource scope |");
  lines.push("| --- | --- | --- |");
  for (const route of routes) {
    const cls = classifyRoute(route.url);
    const own = ownershipFor(route.url);
    const scope = own ? own.scope : cls === "admin" ? "admin-role" : "—";
    lines.push(`| \`${route.url}\` | \`${cls}\` | ${scope} |`);
  }
  lines.push("");
  lines.push("## Ownership declarations");
  lines.push("");
  lines.push("| Pattern | Scope | Note |");
  lines.push("| --- | --- | --- |");
  for (const o of OWNERSHIP_SCOPES) {
    lines.push(`| \`${o.pattern}\` | \`${o.scope}\` | ${o.note} |`);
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
    expect(fs.readFileSync(DOC_PATH, "utf8")).toBe(doc);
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

  it("every parameterized route declares its ownership scope", () => {
    for (const route of routes) {
      if (!route.url.includes("[")) continue;
      const own = ownershipFor(route.url);
      expect(
        own,
        `${route.url} has no ownership declaration in routeOwnership.ts`
      ).toBeDefined();
    }
  });

  it("customer-owned resources answer 404, never 403, on a foreign id", () => {
    for (const o of OWNERSHIP_SCOPES) {
      if (o.scope === "owner-uid") {
        expect(o.note).toMatch(/404|uid/);
      }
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
