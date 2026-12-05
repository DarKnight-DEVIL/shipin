#!/usr/bin/env mjs
/** Drift monitoring for analytics counters.
 *
 * Runs the migration 009 backfill verification and reports any field
 * divergences between stored counters and a fresh scan of the current
 * request data.  Exit 0 = no drift; exit 1 = drift detected with a
 * summary of field differences.
 *
 * Usage:
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
 *   FIREBASE_ADMIN_PROJECT_ID=demo-shipin \
 *   node scripts/check-analytics-drift.mjs
 *
 * This script is intended for local/dev verification only.  In CI it can
 * be run as `npm run check:analytics-counters` (which already does the
 * dry-run + verify dance).
 */

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT_ID = process.env.FIREBASE_ADMIN_PROJECT_ID;

if (!EMULATOR) {
  console.error("❌ FIRESTORE_EMULATOR_HOST is required");
  process.exit(1);
}
if (!PROJECT_ID) {
  console.error("❌ FIREBASE_ADMIN_PROJECT_ID is required");
  process.exit(1);
}

console.log(`🔍 Analytics drift check`);
console.log(`   Emulator: ${EMULATOR}`);
console.log(`   Project:  ${PROJECT_ID}\n`);

console.log(`▶ Running analytics-counters verification...\n`);

const { execSync } = await import("node:child_process");

let stdout = "";
let stderr = "";

try {
  stdout = execSync(
    "node --env-file-if-exists=.env.local scripts/migrations/migration-runner.ts 009-analytics-counters --dry-run --verify",
    {
      cwd: "C:/Users/darkn/shipin/apps/web",
      env: {
        ...process.env,
        FIRESTORE_EMULATOR_HOST: EMULATOR,
        FIREBASE_ADMIN_PROJECT_ID: PROJECT_ID,
      },
      encoding: "utf8",
    }
  );
} catch (e) {
  stdout = e.stdout || "";
  stderr = e.stderr || "";
  if (e.status) {
    console.log(`   (exit code: ${e.status})`);
  }
}

console.log("--- stdout ---");
console.log(stdout);
console.log("--- stderr ---");
console.log(stderr);

if (stdout.includes("counters match")) {
  console.log("✅ Drift check: PASS (exit 0, no drift detected)");
  process.exit(0);
} else {
  console.log("❌ Drift check: FAIL (exit 1, drift detected)");
  const driftMatch = stdout.match(
    /\[009\] counters drifted from a fresh scan of (\d+) request\(s\) \((\d+) difference\(s\):/
  );
  if (driftMatch) {
    const [, count, diffs] = driftMatch;
    console.log(`   ${diffs} field(s) drift across ${count} request(s)`);
  }
  process.exit(1);
}
