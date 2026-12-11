import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  STANDALONE_ARTEFACTS,
  STANDALONE_ENV_FILES,
  STANDALONE_OUTPUT_EXCLUDES,
  STANDALONE_SERVER_ENTRY,
} from "../../standalone-output-excludes.mjs";

const appDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);
const { scripts } = JSON.parse(
  readFileSync(path.join(appDir, "package.json"), "utf8")
) as {
  scripts: Record<string, string>;
};

describe("standalone start contract", () => {
  it("serves the traced standalone build, as the Docker image does", () => {
    // The env files are excluded from the traced tree, so the start command has
    // to read them from the app directory instead.
    //
    // `cross-env NODE_ENV=production` pins BOTH processes: `.env` sets
    // NODE_ENV=development and `.env.local` does not override it, so the
    // standalone server used to boot thinking it was development while the
    // build had inlined production assumptions — /api/health 500-ed at
    // request time (the rate limiter refused to run "in production" with a
    // shared store it could not see). Node's --env-file cannot override a
    // variable the outer shell already carries, so the pin has to be explicit.
    expect(scripts.start).toBe(
      `cross-env NODE_ENV=production node --experimental-strip-types --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/start-preflight.ts && cross-env NODE_ENV=production node --env-file-if-exists=.env --env-file-if-exists=.env.local ${STANDALONE_SERVER_ENTRY}`
    );
    // `next start` reads `.next/` and warns that it does not support standalone
    // output, so it exercises a different server than the one that ships.
    expect(scripts.start).not.toContain("next start");
  });

  it("validates the environment before the server binds a port", () => {
    // `instrumentation.register()` runs the same validator, but only once the
    // server is booting — in a container that is a crash loop. The preflight
    // must therefore run first, and with the same env files the server gets,
    // or it would validate a different environment than the one served.
    const [preflight, server] = scripts.start.split(" && ");

    expect(preflight).toContain("scripts/start-preflight.ts");
    expect(server).toContain(STANDALONE_SERVER_ENTRY);

    const envFlags =
      "--env-file-if-exists=.env --env-file-if-exists=.env.local";
    expect(preflight).toContain(envFlags);
    expect(server).toContain(envFlags);
  });

  it("copies the assets and prunes the artefacts the trace leaves behind", () => {
    expect(scripts.prestart).toBe("node scripts/prepare-standalone.mjs");
  });

  it("makes the build itself serveable, not only the start script", () => {
    // `prestart` is npm lifecycle sugar around `npm start`. Anything that runs
    // `node .next/standalone/apps/web/server.js` directly — a container that
    // bypasses npm, a supervisor, a one-off — skips it and then serves HTML
    // whose `/_next/static` chunks 404. Preparing at build time makes the
    // artefact serveable however it is started; `prestart` stays as the
    // idempotent second pass.
    expect(scripts.build).toContain("node scripts/prepare-standalone.mjs");

    /*
     * The CSP injector must run AFTER prepare-standalone, and that ordering is not
     * cosmetic: prepare copies the traced tree whose HTML was snapshotted by
     * next build, so instrumenting only .next/server/app leaves the Docker and
     * npm start path on the permissive policy. Measured, not assumed - the meta
     * was present in one copy and missing in the other.
     */
    expect(scripts.build.endsWith("node scripts/inject-static-csp.mjs")).toBe(
      true
    );
    expect(scripts.build.indexOf("inject-static-csp")).toBeGreaterThan(
      scripts.build.indexOf("prepare-standalone")
    );
  });

  it("keeps local test artefacts out of the traced tree", () => {
    for (const artefact of [
      "coverage",
      "playwright-report",
      "playwright-test",
      "firestore-debug.log",
    ]) {
      expect(
        STANDALONE_ARTEFACTS,
        `${artefact} is not pruned from the standalone tree`
      ).toContain(artefact);
    }

    // Directories are excluded recursively, files by their own path.
    expect(STANDALONE_OUTPUT_EXCLUDES).toContain("./coverage/**/*");
    expect(STANDALONE_OUTPUT_EXCLUDES).toContain("./playwright-test/**/*");
    expect(STANDALONE_OUTPUT_EXCLUDES).toContain("./firestore-debug.log");
  });

  it("keeps environment files out of the traced tree", () => {
    expect(STANDALONE_ENV_FILES).toContain(".env");
    expect(STANDALONE_OUTPUT_EXCLUDES).toContain("./.env*");
  });

  it("resolves every exclude glob from the app root, as next.config requires", () => {
    expect(STANDALONE_OUTPUT_EXCLUDES.length).toBeGreaterThanOrEqual(
      STANDALONE_ARTEFACTS.length
    );
    for (const glob of STANDALONE_OUTPUT_EXCLUDES) {
      expect(glob.startsWith("./")).toBe(true);
      expect(path.isAbsolute(glob)).toBe(false);
    }
  });
});
