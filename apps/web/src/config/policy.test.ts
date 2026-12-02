import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { API_ROUTE_PATHS } from "./apiRoutes.generated";
import { POLICY, can, policyFor } from "./policy";
import { classifyRoute } from "./routeAuth";

const DOC_PATH = path.resolve(process.cwd(), "../../docs/permissions.md");

const AUDIENCE_RANK = {
  public: 0,
  machine: 1,
  customer: 2,
  admin: 3,
} as const;

describe("authorization policy matrix", () => {
  it("has exactly one entry per API route", () => {
    const declared = POLICY.map((entry) => entry.path);
    const duplicates = declared.filter(
      (path, index) => declared.indexOf(path) !== index
    );

    expect(duplicates).toEqual([]);
    expect([...declared].sort()).toEqual([...API_ROUTE_PATHS].sort());
  });

  it("is never weaker than the proxy classification", () => {
    for (const entry of POLICY) {
      const classification = classifyRoute(entry.path);

      expect(classification, entry.path).not.toBe("unclassified");

      if (classification === "admin") {
        expect(entry.audience, entry.path).toBe("admin");
      }

      if (classification === "customer") {
        expect(
          AUDIENCE_RANK[entry.audience],
          `${entry.path} is classified customer but the policy is ${entry.audience}`
        ).toBeGreaterThanOrEqual(AUDIENCE_RANK.customer);
      }
    }
  });

  it("documents every route in docs/permissions.md", () => {
    const doc = fs.readFileSync(DOC_PATH, "utf8");

    for (const entry of POLICY) {
      expect(
        doc,
        `${entry.path} is missing from docs/permissions.md`
      ).toContain(`\`${entry.path}\``);
    }
  });

  it("does not document routes that no longer exist", () => {
    const doc = fs.readFileSync(DOC_PATH, "utf8");
    const documented = new Set(
      [...doc.matchAll(/`(\/api\/[A-Za-z0-9/[\]_-]+)`/g)].map(
        (match) => match[1]
      )
    );
    const known = new Set(API_ROUTE_PATHS);

    expect([...documented].filter((route) => !known.has(route))).toEqual([]);
  });

  it("declares ownership only where a document is involved", () => {
    for (const entry of POLICY) {
      if (entry.audience === "public" || entry.audience === "machine") {
        expect(entry.ownership, entry.path).toBe("none");
      }

      if (entry.audience === "admin") {
        expect(["any", "none"], entry.path).toContain(entry.ownership);
      }
    }
  });
});

describe("can()", () => {
  it("lets anyone reach public routes", () => {
    expect(can({ role: "anonymous" }, "/api/health")).toBe(true);
    expect(
      can({ role: "customer", uid: "a" }, "/api/tracking/[trackingId]")
    ).toBe(true);
  });

  it("never grants a role access to a machine (cron) route", () => {
    expect(
      can({ role: "admin", uid: "a" }, "/api/admin/payments/reconcile")
    ).toBe(false);
  });

  it("requires a session for customer routes", () => {
    expect(can({ role: "anonymous" }, "/api/requests")).toBe(false);
    // A collection route names no document; the handler scopes the query.
    expect(can({ role: "customer", uid: "a" }, "/api/requests")).toBe(true);
    // A named document still has to belong to the caller.
    expect(
      can({ role: "customer", uid: "a" }, "/api/requests", { ownerId: "b" })
    ).toBe(false);
  });

  it("requires the admin role for admin routes", () => {
    expect(can({ role: "customer", uid: "a" }, "/api/admin/users")).toBe(false);
    expect(can({ role: "admin", uid: "a" }, "/api/admin/users")).toBe(true);
  });

  it("scopes self-owned resources to the owner", () => {
    const request = "/api/requests/[requestId]/status";
    const notifications = "/api/notifications/[notificationId]";
    const actor = { role: "customer" as const, uid: "user-a" };

    expect(can(actor, notifications, { ownerId: "user-b" })).toBe(false);
    expect(can(actor, notifications, { ownerId: "user-a" })).toBe(true);
    expect(
      can({ role: "admin", uid: "admin" }, notifications, {
        ownerId: "user-b",
      })
    ).toBe(false);

    // An admin-only route is reachable by an admin without an owner.
    expect(can({ role: "admin", uid: "admin" }, request)).toBe(true);
  });

  it("lets staff read request-scoped photos but not another user's bell", () => {
    expect(
      can({ role: "admin", uid: "admin" }, "/api/r2/view", {
        ownerId: "user-a",
      })
    ).toBe(true);

    expect(
      can({ role: "customer", uid: "user-b" }, "/api/r2/view", {
        ownerId: "user-a",
      })
    ).toBe(false);
  });

  it("refuses an unknown route", () => {
    expect(policyFor("/api/not-a-route")).toBeUndefined();
    expect(can({ role: "admin", uid: "admin" }, "/api/not-a-route")).toBe(
      false
    );
  });
});
