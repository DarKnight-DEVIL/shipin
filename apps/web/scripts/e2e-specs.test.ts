/**
 * Every Playwright spec must be reachable from CI.
 *
 * Three suites used to sit in `playwright-test/tests/` and pass while nothing
 * ran them: `accessibility.spec.ts` (axe on the public pages) and a duplicated
 * `auth-flow.spec.ts` were missing from the `SPECS` list in
 * `scripts/e2e-local.mjs`, and the README still advertised "an axe accessibility
 * job". A spec nobody runs is worse than no spec: it reads as coverage and
 * silently rots.
 *
 * This test is the mechanical version of that rule — a new spec file fails CI
 * until it is either added to the suite or listed below as deliberately out of
 * scope.
 */

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const SPEC_DIR = path.resolve(import.meta.dirname, "../playwright-test/tests");
const RUNNER = path.resolve(import.meta.dirname, "e2e-local.mjs");
const WORKFLOW_DIR = path.resolve(
  import.meta.dirname,
  "../../../.github/workflows"
);

/** Suites that intentionally never run in CI, with the reason. */
const EXCLUDED: Record<string, string> = {
  // Needs a real PayPal sandbox checkout against a deployed URL; it runs by
  // hand against staging (see DEPLOYMENT.md).
  "admin-refund.spec.ts": "manual staging run",
};

describe("Playwright suite wiring", () => {
  const runner = readFileSync(RUNNER, "utf8");
  const specs = readdirSync(SPEC_DIR).filter((file) =>
    file.endsWith(".spec.ts")
  );

  it("finds the spec files", () => {
    expect(specs.length).toBeGreaterThan(5);
  });

  it("names every spec in the CI runner, in a workflow, or in the exclusion list", () => {
    // Any scheduled workflow counts, not just ci.yml: the synthetic checkout
    // runs nightly from its own cron file, and a spec only a cron runs is
    // exactly as reachable as one a PR runs.
    const workflows = readdirSync(WORKFLOW_DIR)
      .filter((file) => file.endsWith(".yml") || file.endsWith(".yaml"))
      .map((file) => readFileSync(path.join(WORKFLOW_DIR, file), "utf8"))
      .join("\n");

    const unreferenced = specs.filter(
      (file) =>
        !runner.includes(`tests/${file}`) &&
        !workflows.includes(`tests/${file}`) &&
        !(file in EXCLUDED)
    );

    expect(unreferenced).toEqual([]);
  });

  it("keeps the exclusion list honest", () => {
    // A name that no longer exists hides the next real exclusion behind a typo.
    for (const file of Object.keys(EXCLUDED)) {
      expect(specs).toContain(file);
    }
  });

  it("aborts the signed-in run when a seed fails, instead of skipping the specs", () => {
    // The Auth emulator failing to start must be a red run, never a green one
    // with the money paths silently missing: the seeds are chained with `&&`
    // ahead of Playwright, and `seed-auth-user.mjs` exits 1 the moment it
    // cannot reach the emulator. A pre-startup port probe used to sit here and
    // warn about a skip that never happened; if this chain is ever relaxed to
    // `;` or `||`, that silent-skip failure mode is back.
    expect(runner).toContain('"node scripts/e2e/seed-auth-user.mjs && " +');
    expect(runner).toContain(
      "`node scripts/e2e/seed-refund-fixture.mjs && ${playwright}`"
    );
  });
});

describe("rate-limit disable switch is E2E-scoped", () => {
  it("sets the acknowledgement the production build requires", () => {
    // The local suite runs a production build, so RATE_LIMIT_DISABLED alone is
    // no longer honoured there - the ack variable is what keeps a deployment
    // that copied this environment from switching its own limits off.
    const runner = readFileSync(RUNNER, "utf8");

    expect(runner).toContain('RATE_LIMIT_DISABLED: "1"');
    expect(runner).toContain('E2E_RATE_LIMITS_DISABLED_ACK: "1"');
  });
});
