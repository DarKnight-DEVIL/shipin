#!/usr/bin/env node
/**
 * Fail when a workflow runs a local script that does not exist.
 *
 * `.github/workflows/cron-watchdog.yml` called
 * `node scripts/watchdog/cron-watchdog.mjs`, but the file lives at
 * `apps/web/scripts/watchdog/cron-watchdog.mjs`. Every scheduled run failed with
 * `MODULE_NOT_FOUND` — the job whose entire purpose is to notice that other jobs
 * stopped running had itself stopped running, and nothing about the workflow file
 * looked wrong in review.
 *
 * The encoding check next to this one exists for the same reason: a workflow is
 * automation that fails silently, so the static facts about it are checked
 * mechanically rather than by reading.
 *
 * Checked: the first argument of `node`, `npx`, `bash` and `sh` when it looks like
 * a local file. A path is resolved against the repo root, or against the step's
 * `working-directory` when it sets one — the directory the runner actually uses.
 * Falling back across directories would defeat the check: the point is that
 * `node scripts/x.mjs` only works if that file is exactly there.
 *
 * Not checked: expressions (`${{ }}`), anything containing shell variables, and
 * bare command names — those are not files this repo can verify.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const WORKFLOW_DIR = path.resolve(".github/workflows");

/** `node x.mjs`, `bash x.sh`, and the same behind `npx` or a shell operator. */
// `--?(?!-)` keeps the dash count from overlapping `[\w-]+`, which could absorb a
// leading dash and gave this pattern two ways to match the same flag list — the
// backtracking shape CodeQL reports as js/redos. The workflows are our own files,
// but a checker that can be made slow is a checker that can be made to pass.
const INVOCATIONS =
  /(?:^|[\s;&|(])(?:node|npx|bash|sh)(?:\s+--?(?!-)[\w-]+)*\s+["']?([\w@./$-]+\.(?:mjs|cjs|js|ts|sh))["']?/g;

/** A path this script can be sure about. */
function isCheckable(target) {
  if (!target) return false;
  if (target.includes("$")) return false;
  if (target.includes("://")) return false;
  if (target.startsWith("-")) return false;
  // Bare package names (`npx prettier`) have no path separator and no extension.
  return target.includes("/") || target.startsWith(".");
}

function resolveTarget(target, workingDirectory) {
  const resolved = path.resolve(workingDirectory, target);

  return existsSync(resolved) ? resolved : null;
}

const files = existsSync(WORKFLOW_DIR)
  ? readdirSync(WORKFLOW_DIR)
      .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
      .sort()
  : [];

const failures = [];
let checked = 0;

for (const file of files) {
  const workflow = readFileSync(path.join(WORKFLOW_DIR, file), "utf8");

  // Steps start with `      - `; a `working-directory:` applies to the step it is
  // declared in, so it resets there rather than leaking to the next one.
  let workingDirectory = ".";

  for (const [index, line] of workflow.split("\n").entries()) {
    if (/^\s*- /.test(line)) workingDirectory = ".";

    const directory = line.match(/^\s*working-directory:\s*(\S+)/);
    if (directory) {
      workingDirectory = directory[1].replace(/^["']|["']$/g, "");
      continue;
    }

    if (line.trimStart().startsWith("#")) continue;

    for (const match of line.matchAll(INVOCATIONS)) {
      const target = match[1];
      if (!isCheckable(target)) continue;

      checked += 1;
      if (!resolveTarget(target, workingDirectory)) {
        failures.push(
          `${file}:${index + 1} runs ${target}, which does not exist relative to ${workingDirectory}`
        );
      }
    }
  }
}

// wrangler-action pins its own version string, which Dependabot's
// github-actions ecosystem does not bump. Fail when it no longer matches the
// `wrangler` version the repo installs from package-lock.
const lockfilePath = path.resolve("package-lock.json");
if (existsSync(lockfilePath)) {
  const lock = JSON.parse(readFileSync(lockfilePath, "utf8"));
  const lockedWrangler = lock.packages?.["node_modules/wrangler"]?.version;
  if (lockedWrangler) {
    for (const name of files) {
      const content = readFileSync(path.join(WORKFLOW_DIR, name), "utf8");
      for (const match of content.matchAll(/wranglerVersion:\s*"([^"]+)"/g)) {
        if (match[1] !== lockedWrangler) {
          failures.push(
            `${name}: wranglerVersion ${match[1]} != package-lock wrangler ${lockedWrangler}`
          );
        }
      }
    }
  }
}

if (failures.length > 0) {
  process.stderr.write(
    `Workflow script paths: ${failures.length} missing\n${failures
      .map((failure) => `  ${failure}`)
      .join("\n")}\n`
  );
  process.exit(1);
}

process.stdout.write(
  `Workflow script paths: ${checked} local script invocation(s) across ${files.length} workflow(s) resolve.\n`
);
