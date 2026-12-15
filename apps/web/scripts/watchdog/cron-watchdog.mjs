#!/usr/bin/env node
/**
 * Cron watchdog: recover scheduled jobs that GitHub's scheduler starved.
 *
 * GitHub schedules are best-effort — the hourly workflows have been observed
 * running once a day instead of hourly, with no failure to alert on, because a
 * skipped run leaves no failure. Every job already records a heartbeat under
 * `system/cronHeartbeats` (the same document `/api/health` reads), so this
 * script re-derives freshness from the same source of truth:
 *
 *   1. Read the heartbeat document with the Admin SDK credentials.
 *   2. Compute which jobs are past their `staleAfterMs` window (the exact rule
 *      `src/lib/cronHeartbeat.ts` applies for the health probe).
 *   3. Dispatch each stale job's workflow (`workflow_dispatch`), skipping any
 *      whose workflow already has a run in progress.
 *   4. Alert Discord only when something was actually done or the heartbeat
 *      could not be read — a healthy check must stay silent, or a 15-minute
 *      cadence would flood the channel.
 *
 * Runs under plain Node like the backup script: no `@/` alias, no bundler.
 * The job table is imported from `src/lib/cronJobs.ts`, which exists precisely
 * so scripts can share it without pulling `server-only`.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getFirestore } from "firebase-admin/firestore";

import {
  CI_ONLY_SCHEDULES,
  CRON_HEARTBEAT_COLLECTION,
  CRON_HEARTBEAT_DOC,
  CRON_JOBS,
} from "../../src/lib/cronJobs.ts";

/**
 * Scheduled workflow file for each job in `CRON_JOBS`.
 *
 * Exported so the test can assert the mapping is complete against `CRON_JOBS`
 * itself instead of a second copy of the list, which is how `errorWatch` ended
 * up here without the test noticing.
 */
export const JOB_WORKFLOWS = {
  // Dispatch-only, like the rest: Cloudflare schedules it, the workflow exists so
  // the watchdog can re-dispatch a stale job and an operator can trigger a sample
  // by hand.
  healthSnapshot: "health-snapshot-cron.yml",
  quoteExpiry: "expire-quotes-cron.yml",
  paypalSweep: "paypal-sweep-cron.yml",
  notificationOutbox: "notification-outbox-cron.yml",
  paymentReconcile: "paypal-reconcile-cron.yml",
  walletInvariants: "wallet-invariants-cron.yml",
  retentionPurge: "retention-purge.yml",
  firestoreBackup: "firestore-backup.yml",
  analyticsDrift: "analytics-drift-cron.yml",
  errorWatch: "error-watch-cron.yml",
  inspectionObjectSweep: "inspection-object-sweep.yml",
};

/**
 * Which jobs are overdue, by the same rule the health probe uses.
 *
 * `staleAfterMs` is six missed hourly ticks for the hourly jobs and 30 hours
 * for the daily ones (see `src/lib/cronJobs.ts` - the hourly window follows
 * GitHub's real schedule gaps, not the nominal cadence). A job with no heartbeat
 * field counts as stale once the document exists — it has never reported.
 * Exported for tests.
 */
export function computeStaleJobs(heartbeats, now = Date.now()) {
  const stale = [];
  for (const [job, { staleAfterMs }] of Object.entries(CRON_JOBS)) {
    const lastSuccessAt = heartbeats[job];
    if (typeof lastSuccessAt !== "number" || Number.isNaN(lastSuccessAt)) {
      stale.push({ job, ageMinutes: null, lastSuccessAt: null });
      continue;
    }
    const ageMinutes = Math.floor((now - lastSuccessAt) / 60_000);
    if (now - lastSuccessAt > staleAfterMs) {
      stale.push({
        job,
        ageMinutes,
        lastSuccessAt: new Date(lastSuccessAt).toISOString(),
      });
    }
  }
  return stale;
}

/**
 * Which scheduled workflows have not produced a run inside their window.
 *
 * These jobs have no heartbeat to read (see `CI_ONLY_SCHEDULES`), so the only
 * evidence they ran is the GitHub run history. `runs` maps a workflow file to
 * its newest run — `null` when it has never run, `undefined` when the lookup
 * failed. An unknown is not judged: a `gh` hiccup must not page every fifteen
 * minutes, and `main` goes red separately when every lookup failed.
 */
export function computeStaleSchedules(runs, now = Date.now()) {
  const stale = [];

  for (const [workflowFile, { staleAfterMs }] of Object.entries(
    CI_ONLY_SCHEDULES
  )) {
    const run = runs[workflowFile];
    if (run === undefined) continue;

    if (run === null) {
      stale.push({ workflow: workflowFile, ageMinutes: null, lastRunAt: null });
      continue;
    }

    const startedAt = Date.parse(run.createdAt);
    if (Number.isNaN(startedAt)) {
      stale.push({ workflow: workflowFile, ageMinutes: null, lastRunAt: null });
      continue;
    }

    if (now - startedAt > staleAfterMs) {
      stale.push({
        workflow: workflowFile,
        ageMinutes: Math.floor((now - startedAt) / 60_000),
        lastRunAt: new Date(startedAt).toISOString(),
      });
    }
  }

  return stale;
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`missing required env ${name}`);
  return value;
}

async function readHeartbeats() {
  const admin = await import("firebase-admin/app");
  await admin.initializeApp({
    credential: admin.cert({
      projectId: requiredEnv("FIREBASE_ADMIN_PROJECT_ID"),
      clientEmail: requiredEnv("FIREBASE_ADMIN_CLIENT_EMAIL"),
      privateKey: requiredEnv("FIREBASE_ADMIN_PRIVATE_KEY").replace(
        /\\n/g,
        "\n"
      ),
    }),
    projectId: requiredEnv("FIREBASE_ADMIN_PROJECT_ID"),
  });
  const db = getFirestore();
  const snapshot = await db
    .collection(CRON_HEARTBEAT_COLLECTION)
    .doc(CRON_HEARTBEAT_DOC)
    .get();
  if (!snapshot.exists) return null;
  return snapshot.data() ?? {};
}

/** True when the job's workflow has no run still queued or in progress. */
async function workflowIdle(workflowFile) {
  const { execFileSync } = await import("node:child_process");
  const out = execFileSync(
    "gh",
    [
      "run",
      "list",
      "--workflow",
      workflowFile,
      "--limit",
      "1",
      "--json",
      "status",
      "--jq",
      '.[0].status // "none"',
    ],
    { encoding: "utf8" }
  ).trim();
  return out === "completed" || out === "none";
}

async function dispatchWorkflow(workflowFile) {
  const { execFileSync } = await import("node:child_process");
  execFileSync(
    "gh",
    ["workflow", "run", workflowFile, "--repo", process.env.GITHUB_REPOSITORY],
    { stdio: "inherit" }
  );
}

/**
 * The newest run of a workflow, or `null` when it has never run.
 *
 * Throws when `gh` itself fails, so the caller can tell "there is no run" apart
 * from "the question could not be asked" — the first is what this check is for,
 * the second must not be reported as staleness.
 */
async function readLatestRun(workflowFile) {
  const { execFileSync } = await import("node:child_process");
  const out = execFileSync(
    "gh",
    [
      "run",
      "list",
      "--workflow",
      workflowFile,
      "--limit",
      "1",
      "--json",
      "createdAt,status",
    ],
    { encoding: "utf8" }
  ).trim();

  const [run] = JSON.parse(out || "[]");
  return run ? { createdAt: run.createdAt, status: run.status } : null;
}

/** Latest run per workflow that has no heartbeat, plus how many lookups failed. */
async function readLatestRuns() {
  const runs = {};
  let failures = 0;

  for (const workflowFile of Object.keys(CI_ONLY_SCHEDULES)) {
    try {
      runs[workflowFile] = await readLatestRun(workflowFile);
    } catch (error) {
      failures += 1;
      runs[workflowFile] = undefined;
      console.warn(
        `could not read the latest run of ${workflowFile}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  return { runs, failures, total: Object.keys(CI_ONLY_SCHEDULES).length };
}

/**
 * The alert script, resolved from the repo layout rather than a fixed depth.
 *
 * It used to be `new URL("../../../scripts/cron-alert.mjs", import.meta.url)`,
 * which from `apps/web/scripts/watchdog/` resolves to `apps/scripts/` and does
 * not exist — so every alert this watchdog raised died as `MODULE_NOT_FOUND`,
 * inside a best-effort `catch` that only warned. The run stayed green while the
 * message that said what it recovered was never sent. Checked from the module and
 * from the working directory, and a missing script is now an error instead of a
 * path that is only discovered to be wrong when it matters.
 */
export function alertScriptPath() {
  const candidates = [
    // From apps/web/scripts/watchdog/ up to the repo root.
    fileURLToPath(
      new URL("../../../../scripts/cron-alert.mjs", import.meta.url)
    ),
    // Where the workflow starts the script.
    path.resolve(process.cwd(), "scripts/cron-alert.mjs"),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found) return found;

  throw new Error(
    `cannot find scripts/cron-alert.mjs (looked in ${candidates.join(", ")})`
  );
}

async function alert({ color, title, detail }) {
  if (!process.env.ALERT_WEBHOOK_URL) {
    console.log(`ALERT_WEBHOOK_URL unset; would alert (${color}): ${title}`);
    return;
  }
  const { execFileSync } = await import("node:child_process");
  try {
    execFileSync(
      process.execPath,
      [
        alertScriptPath(),
        "--title",
        title,
        "--detail",
        detail,
        "--color",
        color,
      ],
      { stdio: "inherit", env: process.env }
    );
  } catch (error) {
    console.warn(
      `alert delivery failed (best-effort): ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

async function main() {
  let heartbeats;
  try {
    heartbeats = await readHeartbeats();
  } catch (error) {
    // Fail closed: an unreadable heartbeat is itself an incident — the health
    // probe would show the same unavailable state.
    const detail = `The cron watchdog could not read system/${CRON_HEARTBEAT_DOC}: ${
      error instanceof Error ? error.message : String(error)
    }. Freshness for all scheduled jobs is unknown; check the workflow logs.`;
    console.error(detail);
    await alert({
      color: "red",
      title: "Cron watchdog cannot read heartbeats",
      detail,
    });
    process.exitCode = 1;
    return;
  }

  if (heartbeats === null) {
    console.log(
      `no heartbeat document yet at system/${CRON_HEARTBEAT_DOC}; only the workflows without a heartbeat can be judged.`
    );
    heartbeats = {};
  }

  /*
   * Two sources, because they answer the same question about different jobs. A
   * heartbeat says a production job last succeeded; the run history says a
   * workflow that reads no production data at all was scheduled and ran. Both
   * are re-dispatched the same way, so they are handled as one list.
   */
  const { runs, failures, total } = await readLatestRuns();

  if (failures === total) {
    const detail = `The cron watchdog could not read the run history of any scheduled workflow (${total} checked). A schedule that stopped running is invisible from here, which is the failure this check exists to catch; check that \`gh\` can list workflow runs.`;
    console.error(detail);
    await alert({
      color: "red",
      title: "Cron watchdog cannot read the schedule history",
      detail,
    });
    process.exitCode = 1;
    return;
  }

  const stale = computeStaleJobs(heartbeats);
  const staleSchedules = computeStaleSchedules(runs);

  const targets = [...stale, ...staleSchedules]
    .map((entry) =>
      entry.job
        ? {
            label: entry.job,
            workflowFile: JOB_WORKFLOWS[entry.job],
            ageMinutes: entry.ageMinutes,
          }
        : {
            label: entry.workflow,
            workflowFile: entry.workflow,
            ageMinutes: entry.ageMinutes,
          }
    )
    .filter((target) => {
      if (target.workflowFile) return true;
      console.warn(`no workflow mapped for job ${target.label}; skipping`);
      return false;
    });

  if (targets.length === 0) {
    console.log(
      "all scheduled jobs are within their freshness windows " +
        `(${Object.keys(CRON_JOBS).length} heartbeat job(s), ${total} workflow(s) without one).`
    );
    return;
  }

  const dispatched = [];
  const skipped = [];
  for (const target of targets) {
    if (!(await workflowIdle(target.workflowFile))) {
      skipped.push(
        `${target.label} (${target.workflowFile} already has a live run)`
      );
      continue;
    }
    dispatchWorkflow(target.workflowFile);
    dispatched.push(`${target.label} -> ${target.workflowFile}`);
    console.log(
      `dispatched ${target.workflowFile} for stale job ${target.label}` +
        (target.ageMinutes === null
          ? " (never reported)"
          : ` (last success ${target.ageMinutes}m ago)`)
    );
  }

  if (dispatched.length > 0) {
    await alert({
      color: "amber",
      title: `Cron watchdog recovered ${dispatched.length} stale job(s)`,
      detail:
        `Dispatched: ${dispatched.join(", ")}. ` +
        (skipped.length > 0
          ? `Skipped (already running): ${skipped.join(", ")}. `
          : "") +
        "GitHub schedules are best-effort and had starved these jobs; the watchdog re-ran them. If this repeats every cycle, widen the schedule offsets or move to a real scheduler.",
    });
  } else if (skipped.length > 0) {
    console.log(`nothing dispatched; skipped: ${skipped.join(", ")}`);
  }
}

/*
 * Run only when executed, never on import: the unit suite imports
 * `computeStaleSchedules` from this file, and a module-level `main()` would send
 * it to Firestore and `gh` on every import.
 */
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
