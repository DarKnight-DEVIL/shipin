/**
 * The Cloudflare Worker entry and the image-loader decision.
 *
 * Neither is reachable from a normal test: `worker.ts` imports the generated
 * `.open-next/worker.js` and is excluded from `tsc`, and the image setting only
 * shows up in a `cf:build`. Both are one-line changes in a config file that a
 * refactor can silently undo, so they are asserted from the files themselves.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const APP_ROOT = path.resolve(__dirname, "..", "..");
const read = (file: string) =>
  readFileSync(path.join(APP_ROOT, file), "utf8").replace(/\r\n/g, "\n");

describe("Cloudflare Worker entry", () => {
  it("is the wrapper, not the generated file", () => {
    const wrangler = read("wrangler.jsonc");

    expect(wrangler).toContain('"main": "./worker.ts"');
    // Pointing main back at the generated worker would deploy without Sentry
    // and without a build error, which is the failure this guards.
    expect(wrangler).not.toContain('"main": ".open-next/worker.js"');
  });

  it("wraps the OpenNext handler with Sentry and stamps the health probe", () => {
    const worker = read("worker.ts");

    expect(worker).toContain('from "@sentry/nextjs/cloudflare"');
    expect(worker).toContain("Sentry.withSentry(");
    expect(worker).toContain('from "./.open-next/worker.js"');
    expect(worker).toContain("cloudflareSentryOptions(env)");
    // /api/health reports sentry.initialized from this global; without the stamp
    // the Worker would look like Sentry never started.
    expect(worker).toContain("__SHIPIN_SENTRY_BOOT__");
  });

  it("keeps the app project from resolving the generated import", () => {
    const tsconfig = read("tsconfig.json");

    // The app project has allowJs: including worker.ts there would type-check
    // the generated bundle.
    expect(tsconfig).toContain('"worker.ts"');
  });

  it("is type-checked by its own project, with allowJs off", () => {
    const workerConfig = read("tsconfig.worker.json");

    expect(workerConfig).toContain('"allowJs": false');
    expect(workerConfig).toContain('"worker.ts"');
    // The declaration is what makes the import typed without the build output.
    expect(workerConfig).toContain("src/types/opennext-worker.d.ts");
    expect(read("src/types/opennext-worker.d.ts")).toContain(
      'declare module "*.open-next/worker.js"'
    );
  });

  it("runs the worker project as part of typecheck", () => {
    // A project nothing invokes checks nothing; CI runs `npm run typecheck`.
    const pkg = read("package.json");

    expect(pkg).toContain("typecheck:worker");
    expect(pkg).toMatch(/"typecheck": "[^"]*typecheck:worker"/);
  });
});

describe("next/image on Workers", () => {
  it("is explicitly unoptimized", () => {
    const config = read("next.config.ts");

    // Workers has no sharp and no IMAGES binding, so the optimizer only adds a
    // request. See the decision comment in next.config.ts.
    expect(config).toContain("unoptimized: true");
  });
});
