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

import { fileURLToPath } from "node:url";
import { getFirestore } from "firebase-admin/firestore";

import {
  CRON_HEARTBEAT_COLLECTION,
  CRON_HEARTBEAT_DOC,
  CRON_JOBS,
} from "../../src/lib/cronJobs.ts";

/** Scheduled workflow file for each job in `CRON_JOBS`. */
const JOB_WORKFLOWS = {
  quoteExpiry: "expire-quotes-cron.yml",
  paypalSweep: "paypal-sweep-cron.yml",
  notificationOutbox: "notification-outbox-cron.yml",
  paymentReconcile: "paypal-reconcile-cron.yml",
  walletInvariants: "wallet-invariants-cron.yml",
  retentionPurge: "retention-purge.yml",
  firestoreBackup: "firestore-backup.yml",
  analyticsDrift: "analytics-drift-cron.yml",
};

/**
 * Which jobs are overdue, by the same rule the health probe uses.
 *
 * `staleAfterMs` is three missed hourly ticks for the hourly jobs and 30 hours
 * for the daily ones (see `src/lib/cronJobs.ts`). A job with no heartbeat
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
        fileURLToPath(
          new URL("../../../scripts/cron-alert.mjs", import.meta.url)
        ),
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
      `no heartbeat document yet at system/${CRON_HEARTBEAT_DOC}; nothing to judge.`
    );
    return;
  }

  const stale = computeStaleJobs(heartbeats);
  if (stale.length === 0) {
    console.log("all scheduled jobs are within their freshness windows.");
    return;
  }

  const dispatched = [];
  const skipped = [];
  for (const entry of stale) {
    const workflowFile = JOB_WORKFLOWS[entry.job];
    if (!workflowFile) {
      console.warn(`no workflow mapped for job ${entry.job}; skipping`);
      continue;
    }
    if (!(await workflowIdle(workflowFile))) {
      skipped.push(`${entry.job} (${workflowFile} already has a live run)`);
      continue;
    }
    dispatchWorkflow(workflowFile);
    dispatched.push(`${entry.job} -> ${workflowFile}`);
    console.log(
      `dispatched ${workflowFile} for stale job ${entry.job}` +
        (entry.ageMinutes === null
          ? " (never reported)"
          : ` (last success ${entry.ageMinutes}m ago)`)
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

// The placeholder above is never used; firebase-admin's default app handle is
// obtained through initializeApp + Firestore below.
await main();
