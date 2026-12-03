#!/usr/bin/env node
/**
 * Firestore → R2 backup.
 *
 * The documented backup in `docs/OPERATIONS.md` is `gcloud firestore export`,
 * which needs the Blaze plan. This does the same job on the free Spark plan: it
 * reads every collection through the Admin SDK and writes one gzipped JSON
 * snapshot into the R2 bucket the app already uses, daily, with bounded
 * retention.
 *
 * A backup nobody has restored is a backup nobody can restore, so the format is
 * deliberately plain and self-describing: one object per run, collections keyed
 * by name, documents keyed by id, and every non-JSON Firestore type tagged with
 * `__type` so it can be put back exactly.
 *
 * A successful run also records a heartbeat under `system/cronHeartbeats`, the
 * same document the cron routes write, so `/api/health` reports a skipped
 * backup the way it reports a skipped sweep.
 *
 * Usage (npm run backup:firestore):
 *   --keep-days 30   how many days of snapshots to retain (default 30)
 *   --dry-run        read and serialise, print the summary, upload nothing
 */

import { createGzip } from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { Firestore } from "firebase-admin/firestore";

import {
  CRON_HEARTBEAT_COLLECTION,
  CRON_HEARTBEAT_DOC,
  type CronJob,
} from "../../src/lib/cronJobs.ts";

export const BACKUP_PREFIX = "backups";
export const DEFAULT_KEEP_DAYS = 30;

/* --------------------------------------------------------------- encoding -- */

/**
 * Firestore values that JSON cannot carry.
 *
 * `JSON.stringify` turns a DocumentReference into `{}` and a GeoPoint into its
 * own private fields, so a snapshot taken without this is not restorable - it is
 * a quiet data-loss bug that only shows up on the day it is needed.
 */
export function serializeBackupValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(serializeBackupValue);

  const candidate = value as Record<string, unknown>;

  // Timestamp: same { seconds, nanoseconds } shape as the API wire format.
  if (
    typeof candidate.toDate === "function" &&
    typeof candidate.seconds === "number"
  ) {
    return {
      __type: "timestamp",
      seconds: candidate.seconds,
      nanoseconds:
        typeof candidate.nanoseconds === "number" ? candidate.nanoseconds : 0,
    };
  }

  // DocumentReference: the path is the value.
  if (
    typeof candidate.path === "string" &&
    typeof candidate.firestore === "object"
  ) {
    return { __type: "reference", path: candidate.path };
  }

  // GeoPoint.
  if (
    typeof candidate.latitude === "number" &&
    typeof candidate.longitude === "number"
  ) {
    return {
      __type: "geopoint",
      latitude: candidate.latitude,
      longitude: candidate.longitude,
    };
  }

  // Bytes.
  if (typeof candidate.toBase64 === "function") {
    return { __type: "bytes", base64: String(candidate.toBase64()) };
  }

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(candidate)) {
    result[key] = serializeBackupValue(entry);
  }

  return result;
}

/* ------------------------------------------------------------------ naming -- */

/** `backups/2026-11-28T14-05-00Z.json.gz` — sortable, so retention is a string compare. */
export function backupObjectKey(stamp: Date, prefix = BACKUP_PREFIX): string {
  const iso = stamp
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
    .replace(/:/g, "-");

  return `${prefix}/${iso}.json.gz`;
}

/** The stamp inside a backup key, or null when the key is not one of ours. */
export function stampFromKey(key: string): string | null {
  const match =
    /(?:^|\/)(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z)\.json\.gz$/.exec(key);

  return match ? match[1] : null;
}

/**
 * Keys to delete: everything older than the retention window.
 *
 * Derived from the key and not from the bucket's timestamps so the rule is
 * testable without a network, and so a mis-set clock on the bucket cannot prune
 * yesterday's only backup.
 */
export function backupsToPrune(
  keys: string[],
  now: Date,
  keepDays = DEFAULT_KEEP_DAYS
): string[] {
  const cutoff = new Date(now.getTime() - keepDays * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  return keys.filter((key) => {
    const stamp = stampFromKey(key);
    if (!stamp) return false;

    return stamp.slice(0, 10) < cutoff;
  });
}

/** The job key `/api/health` reads; typed so a rename breaks the build, not the probe. */
const BACKUP_JOB: CronJob = "firestoreBackup";

/**
 * Record the nightly run for the freshness check.
 *
 * Takes the script's own Firestore handle: this runs outside Next, where
 * `@/lib/cronHeartbeat` and its `server-only` marker cannot load. Never throws —
 * the snapshot is already in R2, and a missing heartbeat must not fail the run
 * that produced it.
 */
export async function recordBackupHeartbeat(
  db: Firestore,
  at: number = Date.now()
): Promise<void> {
  try {
    await db
      .collection(CRON_HEARTBEAT_COLLECTION)
      .doc(CRON_HEARTBEAT_DOC)
      .set({ [BACKUP_JOB]: at }, { merge: true });
  } catch (error) {
    console.warn(
      `heartbeat not recorded: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/* ------------------------------------------------------------------- main -- */

interface Options {
  keepDays: number;
  dryRun: boolean;
}

function parseOptions(argv: string[]): Options {
  const keepIndex = argv.indexOf("--keep-days");
  const keepDays =
    keepIndex === -1 ? DEFAULT_KEEP_DAYS : Number(argv[keepIndex + 1]);

  return {
    keepDays:
      Number.isFinite(keepDays) && keepDays > 0 ? keepDays : DEFAULT_KEEP_DAYS,
    dryRun: argv.includes("--dry-run"),
  };
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(
      `${name} is not set. The backup needs the same Firebase Admin credentials and R2 bucket as the app (see docs/OPERATIONS.md -> Backups).`
    );
  }

  return value;
}

async function gzip(text: string): Promise<Buffer> {
  const chunks: Buffer[] = [];

  await pipeline(
    Readable.from([Buffer.from(text, "utf8")]),
    createGzip({ level: 9 }),
    async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) chunks.push(Buffer.from(chunk));
    }
  );

  return Buffer.concat(chunks);
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));

  const { initializeApp, cert } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  const {
    S3Client,
    PutObjectCommand,
    ListObjectsV2Command,
    DeleteObjectCommand,
  } = await import("@aws-sdk/client-s3");

  const projectId = requiredEnv("FIREBASE_ADMIN_PROJECT_ID");
  const bucket = requiredEnv("R2_BUCKET_NAME");
  const accountId = requiredEnv("R2_ACCOUNT_ID");
  const accessKeyId = requiredEnv("R2_ACCESS_KEY_ID");
  const secretAccessKey = requiredEnv("R2_SECRET_ACCESS_KEY");

  initializeApp({
    credential: cert({
      projectId,
      clientEmail: requiredEnv("FIREBASE_ADMIN_CLIENT_EMAIL"),
      privateKey: requiredEnv("FIREBASE_ADMIN_PRIVATE_KEY").replace(
        /\\n/g,
        "\n"
      ),
    }),
  });

  const db = getFirestore();
  const collections = await db.listCollections();

  const snapshot: Record<string, { id: string; data: unknown }[]> = {};
  let total = 0;

  for (const collection of collections) {
    const docs = await collection.get();
    snapshot[collection.id] = docs.docs.map((doc) => ({
      id: doc.id,
      data: serializeBackupValue(doc.data()),
    }));
    total += docs.size;
    console.log(`  ${collection.id}: ${docs.size} document(s)`);
  }

  const stamp = new Date();
  const key = backupObjectKey(stamp);
  const body = await gzip(
    JSON.stringify({
      projectId,
      exportedAt: stamp.toISOString(),
      collections: Object.keys(snapshot).length,
      documents: total,
      data: snapshot,
    })
  );

  console.log(
    `\n${Object.keys(snapshot).length} collection(s), ${total} document(s), ${(body.length / 1024 / 1024).toFixed(2)} MB compressed`
  );

  if (options.dryRun) {
    console.log(`--dry-run: would upload ${key}`);
    return;
  }

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });

  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: "application/gzip",
    })
  );

  console.log(`uploaded ${key}`);

  // After the upload, never before: the heartbeat claims a restorable snapshot
  // exists, so it must not be written by a run whose object did not land.
  await recordBackupHeartbeat(db, stamp.getTime());

  // Retention. Best effort: a failed prune must not fail a backup that already
  // landed, because the object is the part that matters.
  try {
    const listed = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: `${BACKUP_PREFIX}/` })
    );
    const keys = (listed.Contents ?? [])
      .map((item) => item.Key ?? "")
      .filter(Boolean);
    const stale = backupsToPrune(keys, stamp, options.keepDays);

    for (const staleKey of stale) {
      await client.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: staleKey })
      );
      console.log(`pruned ${staleKey}`);
    }

    console.log(
      `retention: kept ${keys.length - stale.length} snapshot(s), pruned ${stale.length} older than ${options.keepDays} day(s)`
    );
  } catch (error) {
    console.warn(
      `retention skipped: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

const invokedDirectly =
  process.argv[1]?.endsWith("firestore-backup.ts") ||
  process.argv[1]?.endsWith("firestore-backup.mjs");

if (invokedDirectly) {
  main().catch((error) => {
    console.error(
      `\nbackup failed: ${error instanceof Error ? error.message : String(error)}`
    );
    process.exit(1);
  });
}
