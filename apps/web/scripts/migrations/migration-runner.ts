#!/usr/bin/env node
/**
 * Firestore Migration Runner
 *
 * Usage:
 *   node --env-file=.env.local scripts/migrations/migration-runner.ts <migration-name> [--dry-run]
 *
 * Each migration is a TypeScript file in scripts/migrations/ that exports:
 *   - name: string
 *   - up: (db: Firestore, batchSize?: number, dryRun?: boolean) => Promise<{ processed: number; failed: number }>
 *   - down?: (db: Firestore) => Promise<void>  // optional rollback
 *
 * `up` must honour `dryRun` by reading and counting without committing. The
 * runner cannot enforce that, and a dry run that silently wrote would be worse
 * than no flag at all.
 *
 * Migrations are tracked in the `migrations` collection to ensure idempotency.
 */

import { getApps, initializeApp, cert, type App } from "firebase-admin/app";
import {
  getFirestore,
  type Firestore,
  FieldValue,
  Timestamp,
} from "firebase-admin/firestore";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { readdirSync } from "node:fs";
import { normalizePrivateKey } from "../../src/lib/privateKey.ts";
import {
  CRON_HEARTBEAT_COLLECTION,
  CRON_HEARTBEAT_DOC,
  CRON_JOBS,
  type CronJob,
} from "../../src/lib/cronJobs.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const MIGRATIONS_DIR = join(__dirname, "..", "migrations");

interface Migration {
  name: string;
  up: (
    db: Firestore,
    batchSize?: number,
    dryRun?: boolean
  ) => Promise<{ processed: number; failed: number }>;
  down?: (db: Firestore) => Promise<void>;
}

interface MigrationRecord {
  name: string;
  appliedAt: Timestamp;
  status: "completed" | "failed";
  processed?: number;
  failed?: number;
  error?: string;
}

function getAdminApp(): App {
  if (getApps().length > 0) return getApps()[0];

  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
  const rawPrivateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY;

  /*
   * The emulator never checks a credential, so a dry run against it — which
   * is what CI does — needs no service-account material and must not require
   * it: cert() parses the private key at init, so dummy values fail harder
   * than missing ones. The emulator host alone selects this path.
   */
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    return initializeApp({ projectId: projectId || "demo-shipin" });
  }

  if (!projectId || !clientEmail || !rawPrivateKey) {
    throw new Error("Missing Firebase Admin environment variables");
  }

  const privateKey = normalizePrivateKey(rawPrivateKey);

  return initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
  });
}

async function getMigrationModule(name: string): Promise<Migration> {
  const filePath = join(MIGRATIONS_DIR, `${name}.ts`);
  const mod = await import(pathToFileURL(filePath).href);
  if (!mod.name || !mod.up) {
    throw new Error(`Migration ${name} must export 'name' and 'up' function`);
  }
  return mod as Migration;
}

async function listMigrations(): Promise<string[]> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter(
      (f) =>
        f.endsWith(".ts") &&
        !f.endsWith(".d.ts") &&
        // The suite next to 002 and this runner both match `*.ts`; listing
        // them as migrations invites `npm run migrate -- <test>`.
        !f.endsWith(".test.ts") &&
        f !== "migration-runner.ts"
    )
    .map((f) => f.slice(0, -3))
    .sort();
  return files;
}

/** Nama migrasi yang punya down() — untuk pesan error saat --down ditolak. */
async function listMigrationsWithDown(): Promise<string[]> {
  const withDown: string[] = [];
  for (const name of await listMigrations()) {
    const mod = await getMigrationModule(name);
    if (typeof mod.down === "function") withDown.push(name);
  }
  return withDown;
}

async function isApplied(db: Firestore, name: string): Promise<boolean> {
  const snap = await db.collection("migrations").doc(name).get();
  if (!snap.exists) return false;
  const data = snap.data();
  return data?.status === "completed";
}

/**
 * Records a successful run at `system/cronHeartbeats.<job>`.
 *
 * A scheduled *verifier* — the analytics counter scan, and anything else that
 * compares two collections without writing — has no route to record a heartbeat
 * the way the cron endpoints do. The command that performs the check says so
 * itself instead: `/api/health` reads the field, and `cron-watchdog` re-dispatches
 * a job whose field has gone stale. Without it, a run GitHub skipped is silent,
 * and a check that never ran reads exactly like a check that found nothing.
 *
 * Never throws: the migration already produced a real answer, and a missing
 * heartbeat must not fail the run that produced it.
 */
async function recordHeartbeat(db: Firestore, job: CronJob): Promise<void> {
  try {
    await db
      .collection(CRON_HEARTBEAT_COLLECTION)
      .doc(CRON_HEARTBEAT_DOC)
      .set({ [job]: Date.now() }, { merge: true });
    console.log(`   💓 Heartbeat recorded for ${job}`);
  } catch (error) {
    console.warn(
      `   ⚠️  Heartbeat not recorded for ${job}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

async function markApplied(
  db: Firestore,
  name: string,
  record: Omit<MigrationRecord, "name" | "appliedAt">
): Promise<void> {
  await db
    .collection("migrations")
    .doc(name)
    .set({
      ...record,
      name,
      appliedAt: FieldValue.serverTimestamp(),
    });
}

async function runMigration(
  migration: Migration,
  db: Firestore,
  dryRun: boolean,
  batchSize = 500
): Promise<{ processed: number; failed: number }> {
  console.log(`\n🚀 Running migration: ${migration.name}`);
  console.log(`   Dry run: ${dryRun ? "YES" : "NO"}`);
  console.log(`   Batch size: ${batchSize}`);

  const startTime = Date.now();

  try {
    const result = await migration.up(db, batchSize, dryRun);
    const duration = Date.now() - startTime;

    if (!dryRun) {
      await markApplied(db, migration.name, {
        status: "completed",
        processed: result.processed,
        failed: result.failed,
      });
    }

    console.log(`   ✅ Completed in ${duration}ms`);
    console.log(`   Processed: ${result.processed}, Failed: ${result.failed}`);
    return result;
  } catch (error) {
    const duration = Date.now() - startTime;
    const errMsg = error instanceof Error ? error.message : String(error);

    if (!dryRun) {
      await markApplied(db, migration.name, {
        status: "failed",
        error: errMsg,
      });
    }

    console.error(`   ❌ Failed after ${duration}ms: ${errMsg}`);
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const migrationName = args[0];
  const dryRun = args.includes("--dry-run");
  const down = args.includes("--down");
  const heartbeatJob = args
    .find((arg) => arg.startsWith("--heartbeat="))
    ?.slice("--heartbeat=".length) as CronJob | undefined;

  /*
   * A typo here would write a heartbeat nobody reads while the job it was meant
   * for stays visibly stale, so an unknown name is refused rather than stored.
   */
  if (heartbeatJob !== undefined && !(heartbeatJob in CRON_JOBS)) {
    console.error(
      `❌ Unknown --heartbeat job: ${heartbeatJob}. Known jobs: ${Object.keys(CRON_JOBS).join(", ")}`
    );
    process.exit(1);
  }

  if (!migrationName || migrationName === "--help" || migrationName === "-h") {
    console.log(
      "Usage: node migration-runner.ts <migration-name|all> [--dry-run] [--down] [--heartbeat=<job>]"
    );
    console.log("\nAvailable migrations:");
    const migrations = await listMigrations();
    for (const m of migrations) console.log(`  - ${m}`);
    console.log("  - all (every migration, in order, skipping applied ones)");
    process.exit(migrationName ? 0 : 1);
  }

  if (dryRun && down) {
    console.error(
      "--dry-run and --down cannot be combined: down runs for real or not at all."
    );
    process.exit(1);
  }

  if (migrationName === "list") {
    const migrations = await listMigrations();
    for (const m of migrations) console.log(m);
    process.exit(0);
  }

  // `all` exists because the first production run had to be typed one
  // migration at a time, and a skipped migration looks exactly like a run that
  // failed quietly. Applied migrations are skipped, not re-run, and the first
  // failure stops the sequence - a later migration must not build on one that
  // did not finish.
  if (migrationName === "all") {
    if (down) {
      console.error(
        "--down needs a specific migration: rollbacks are per-migration and only some exist."
      );
      process.exit(1);
    }

    try {
      const app = getAdminApp();
      const db = getFirestore(app);
      const available = (await listMigrations()).filter(
        // `dry-run-all` is a helper script that appears in the list, not a
        // migration with an `up()`.
        (name) => name !== "dry-run-all"
      );

      const summary: string[] = [];

      for (const name of available) {
        if (!dryRun && (await isApplied(db, name))) {
          console.log(`⏭  ${name}: already applied`);
          summary.push(`${name}: skipped (applied)`);
          continue;
        }

        console.log(`\n🚀 Running: ${name}`);
        const migration = await getMigrationModule(name);

        await runMigration(migration, db, dryRun);
        summary.push(`${name}: ${dryRun ? "dry-run ok" : "applied"}`);
      }

      console.log("\n=== Summary ===");
      for (const line of summary) console.log(`  ${line}`);
      console.log(
        dryRun
          ? "\n🔍 Dry run complete. No changes persisted."
          : "\n✅ All migrations applied."
      );
    } catch (error) {
      console.error(
        "\n❌ Migration sequence stopped:",
        error instanceof Error ? error.message : error
      );
      process.exit(1);
    } finally {
      const apps = getApps();
      await Promise.all(apps.map((a) => (a as any).delete()));
    }

    return;
  }

  try {
    const app = getAdminApp();
    const db = getFirestore(app);

    // Check if migration exists
    const available = await listMigrations();
    if (!available.includes(migrationName)) {
      console.error(`❌ Migration not found: ${migrationName}`);
      console.log("Available:", available.join(", "));
      process.exit(1);
    }

    /*
     * A dry run is read-only, so it stays available after the migration has been
     * applied. That is what makes the backfill's dry run useful as a post-deploy
     * check: rerunning it reports every document whose stored value has drifted
     * since, which is exactly what a dual-write rollout can introduce.
     */
    if (!dryRun && (await isApplied(db, migrationName))) {
      console.log(
        `⚠️  Migration ${migrationName} already applied. Re-run with --dry-run to inspect the data without writing.`
      );
      process.exit(0);
    }

    const migration = await getMigrationModule(migrationName);

    if (down) {
      if (typeof migration.down !== "function") {
        console.error(
          `❌ ${migrationName} has no down() — rollback is deliberately unsupported for it.`
        );
        console.log(
          "Migrations with down(): " +
            (await listMigrationsWithDown()).join(", ") +
            "\nAll others are forward-only by design (see each file's header)."
        );
        process.exit(1);
      }
      if (!dryRun && (await isApplied(db, migrationName))) {
        // Rollback means the migration is no longer applied: drop the record so
        // a later `up` can run again cleanly.
        await db.collection("migrations").doc(migrationName).delete();
      }
      await migration.down(db);
      console.log("\n✅ Rollback complete.");
      return;
    }

    await runMigration(migration, db, dryRun);

    /*
     * After the migration, not before: the heartbeat means "this check
     * succeeded", so a run that threw above must not refresh it.
     */
    if (heartbeatJob) await recordHeartbeat(db, heartbeatJob);

    if (dryRun) {
      console.log("\n🔍 Dry run complete. No changes persisted.");
    } else {
      console.log("\n✅ Migration applied successfully!");
    }
  } catch (error) {
    console.error(
      "\n❌ Migration failed:",
      error instanceof Error ? error.message : error
    );
    process.exit(1);
  } finally {
    // Clean up
    const apps = getApps();
    await Promise.all(apps.map((a) => (a as any).delete()));
  }
}

main();
