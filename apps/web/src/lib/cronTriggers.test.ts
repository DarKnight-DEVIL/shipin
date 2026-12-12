import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { signCronRequest, verifyCronRequest } from "./cronAuth";
import { CRON_JOBS } from "./cronJobs";
import {
  CRON_EXPRESSIONS,
  CRON_ROUTES,
  CRON_TRIGGERS,
  dispatchFor,
} from "./cronTriggers";

const REPO_WEB = process.cwd();

/**
 * Jobs whose work is a Node script rather than an HTTP route: they run under
 * plain Node with credentials a Worker must not hold, so they keep a GitHub
 * schedule and never appear in `CRON_TRIGGERS`.
 */
const SCRIPT_DRIVEN = ["analyticsDrift", "firestoreBackup"] as const;

/**
 * The Workers Free plan allows five cron triggers per account; a sixth fails the
 * deploy with `code: 10072`. Asserted so the grouping is not quietly undone by
 * giving one job its own expression.
 */
const FREE_PLAN_TRIGGER_LIMIT = 5;

/** The `crons` array from `wrangler.jsonc`, read as configured text. */
function wranglerCrons(): string[] {
  const config = readFileSync(
    path.join(REPO_WEB, "wrangler.jsonc"),
    "utf8"
  ).replace(/^\s*\/\/.*$/gm, "");
  const match = config.match(
    /"triggers"\s*:\s*\{[\s\S]*?"crons"\s*:\s*\[([\s\S]*?)\]/
  );
  if (!match) throw new Error("wrangler.jsonc has no triggers.crons array");
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

describe("CRON_TRIGGERS", () => {
  it("matches the crons declared in wrangler.jsonc exactly", () => {
    // A trigger with no route fails silently at 3am; a route with no trigger
    // never runs at all. Both are invisible without this assertion.
    expect([...wranglerCrons()].sort()).toEqual([...CRON_EXPRESSIONS].sort());
  });

  it("stays inside the free-plan trigger limit", () => {
    expect(CRON_EXPRESSIONS.length).toBeLessThanOrEqual(
      FREE_PLAN_TRIGGER_LIMIT
    );
    expect(wranglerCrons().length).toBeLessThanOrEqual(FREE_PLAN_TRIGGER_LIMIT);
  });

  it("covers every heartbeat job except the two script-driven ones", () => {
    const covered = new Set(CRON_ROUTES.map((t) => t.job));
    const expected = Object.keys(CRON_JOBS).filter(
      (job) => !SCRIPT_DRIVEN.includes(job as (typeof SCRIPT_DRIVEN)[number])
    );
    expect([...covered].sort()).toEqual(expected.sort());
  });

  it("declares the job keys that already exist in CRON_JOBS", () => {
    // Catches a typo'd heartbeat key, which would record nothing and read as
    // "never ran" forever.
    for (const trigger of CRON_ROUTES) {
      expect(Object.keys(CRON_JOBS)).toContain(trigger.job);
    }
  });

  it("gives every job its own path", () => {
    const paths = CRON_ROUTES.map((t) => t.path);
    expect(new Set(paths).size).toBe(paths.length);
    // The same job must not be scheduled twice, or it runs twice per tick.
    const jobs = CRON_ROUTES.map((t) => t.job);
    expect(new Set(jobs).size).toBe(jobs.length);
  });

  it("routes every trigger at a route that exists on disk", () => {
    for (const trigger of CRON_ROUTES) {
      const route = trigger.path.split("?")[0];
      const file = path.join(REPO_WEB, "src/app", route, "route.ts");
      expect(existsSync(file), `${trigger.job}: no route.ts for ${route}`).toBe(
        true
      );
    }
  });

  it("only dispatches expressions it knows", () => {
    expect(dispatchFor(CRON_EXPRESSIONS[0]).length).toBeGreaterThan(0);
    // An expression added in the dashboard, not in the table: the handler logs
    // and returns instead of throwing on every tick.
    expect(dispatchFor("0 0 * * *")).toEqual([]);
    expect(dispatchFor("")).toEqual([]);
  });

  it("signs a request the cron routes accept", async () => {
    // The worker's scheduled handler is a *caller* of the same scheme the
    // routes verify, so the round trip is what has to hold: sign exactly as
    // worker.ts does, then hand the request to the verifier the routes use.
    const secret = "test-cron-secret-value";
    const trigger = CRON_ROUTES[0];
    const url = new URL(trigger.path, "https://shipin-web.example.test");
    const timestamp = String(Date.now());
    const signature = signCronRequest(
      "POST",
      url.pathname + url.search,
      timestamp,
      "",
      secret
    );

    const request = new Request(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-cron-timestamp": timestamp,
        "x-cron-signature": signature,
      },
      body: "",
    });

    await expect(verifyCronRequest(request, secret)).resolves.toBe(true);
    // Wrong secret fails, which is the property the HMAC exists for.
    await expect(verifyCronRequest(request, "other-secret")).resolves.toBe(
      false
    );
  });

  it("keeps the query string inside the signed payload", () => {
    // inspectionObjectSweep passes ?dryRun=false and the signature covers path
    // plus query, so a trigger that dropped the query would be rejected.
    const sweep = CRON_ROUTES.find((t) => t.job === "inspectionObjectSweep");
    expect(sweep?.path).toContain("?");
    expect(new URL(sweep!.path, "https://x.test").search).toBe("?dryRun=false");
  });
});
