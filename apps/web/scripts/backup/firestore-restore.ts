#!/usr/bin/env node
/**
 * Restore drill for the R2 Firestore snapshots.
 *
 * A backup that has never been restored is a guess. This rebuilds a snapshot
 * into the **Firestore emulator** so the `__type` encoding is proven to round
 * trip, without any possibility of touching the live project: the script
 * refuses to run unless `FIRESTORE_EMULATOR_HOST` is set, and it refuses a
 * project id that is not the emulator's.
 *
 * Usage:
 *   npm run restore:firestore -- --from backups/2026-11-28T17-18-36Z.json.gz
 *   npm run restore:firestore -- --from <key> --dry-run
 *
 * Run it through the emulator so the environment is set up for you:
 *   npx firebase-tools emulators:exec --only firestore --project shipin-e2e \
 *     "node --experimental-strip-types scripts/backup/firestore-restore.ts --from <key>"
 */

import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";

export const DEFAULT_PREFIX = "backups";

/* --------------------------------------------------------------- decoding -- */

export interface DecodedValue {
  __type: "timestamp" | "reference" | "geopoint" | "bytes";
  seconds?: number;
  nanoseconds?: number;
  path?: string;
  latitude?: number;
  longitude?: number;
  base64?: string;
}

export function isEncodedValue(value: unknown): value is DecodedValue {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { __type?: unknown }).__type === "string"
  );
}

export interface DecodeContext {
  timestamp: (args: { seconds: number; nanoseconds: number }) => unknown;
  reference: (path: string) => unknown;
  geopoint: (args: { latitude: number; longitude: number }) => unknown;
  bytes: (base64: string) => unknown;
}

/**
 * Reverse of `serializeBackupValue`.
 *
 * The constructors are injected so the inverse is testable without the Admin
 * SDK, and so the module cannot accidentally reach a live Firestore.
 */
export function decodeBackupValue(value: unknown, ctx: DecodeContext): unknown {
  if (Array.isArray(value))
    return value.map((entry) => decodeBackupValue(entry, ctx));

  if (isEncodedValue(value)) {
    switch (value.__type) {
      case "timestamp":
        return ctx.timestamp({
          seconds: value.seconds ?? 0,
          nanoseconds: value.nanoseconds ?? 0,
        });
      case "reference":
        return ctx.reference(value.path ?? "");
      case "geopoint":
        return ctx.geopoint({
          latitude: value.latitude ?? 0,
          longitude: value.longitude ?? 0,
        });
      case "bytes":
        return ctx.bytes(value.base64 ?? "");
      default:
        return value;
    }
  }

  if (typeof value !== "object" || value === null) return value;

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    out[key] = decodeBackupValue(entry, ctx);
  }

  return out;
}

/** Batches a restore so a large snapshot does not exceed the 500-write limit. */
export function restoreBatches<T>(items: T[], size = 400): T[][] {
  const batches: T[][] = [];

  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }

  return batches;
}

/* ------------------------------------------------------------------- main -- */

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function refuse(message: string): never {
  console.error(`restore refused: ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
  if (!emulatorHost) {
    refuse(
      "FIRESTORE_EMULATOR_HOST is not set. This drill only ever writes to the emulator; run it through `firebase emulators:exec --only firestore`."
    );
  }

  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID ?? "";
  if (!projectId.includes("e2e") && !projectId.includes("demo")) {
    refuse(
      `project id "${projectId}" does not look like an emulator project. Set FIREBASE_ADMIN_PROJECT_ID to the emulator project (e.g. shipin-e2e).`
    );
  }

  const key = arg("from");
  if (!key) refuse("--from <object key in the bucket> is required");

  const dryRun = process.argv.includes("--dry-run");
  const keepGoingOnError = process.argv.includes("--allow-errors");

  const { initializeApp } = await import("firebase-admin/app");
  const { getFirestore, Timestamp, GeoPoint } =
    await import("firebase-admin/firestore");
  const { S3Client, GetObjectCommand } = await import("@aws-sdk/client-s3");

  initializeApp({ projectId });
  const db = getFirestore();

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
    },
  });

  const object = await client.send(
    new GetObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key: key })
  );

  if (!object.Body) refuse(`no body for ${key}`);

  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    const gunzip = createGunzip();

    Readable.from(object.Body as AsyncIterable<Uint8Array>)
      .pipe(gunzip)
      .on("data", (chunk: Buffer) => chunks.push(chunk))
      .on("end", resolve)
      .on("error", reject);
  });

  const snapshot = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
    exportedAt: string;
    collections: number;
    documents: number;
    data: Record<string, { id: string; data: unknown }[]>;
  };

  console.log(
    `snapshot ${key}: ${snapshot.collections} collection(s), ${snapshot.documents} document(s), exported ${snapshot.exportedAt}`
  );

  const ctx: DecodeContext = {
    timestamp: ({ seconds, nanoseconds }) =>
      new Timestamp(seconds, nanoseconds),
    reference: (path) => db.doc(path),
    geopoint: ({ latitude, longitude }) => new GeoPoint(latitude, longitude),
    bytes: (base64) => Buffer.from(base64, "base64"),
  };

  let restored = 0;
  const failures: string[] = [];

  for (const [collection, documents] of Object.entries(snapshot.data)) {
    for (const batchOfDocs of restoreBatches(documents)) {
      if (dryRun) {
        restored += batchOfDocs.length;
        continue;
      }

      const batch = db.batch();

      for (const doc of batchOfDocs) {
        batch.set(
          db.collection(collection).doc(doc.id),
          decodeBackupValue(doc.data, ctx) as Record<string, unknown>
        );
      }

      try {
        await batch.commit();
        restored += batchOfDocs.length;
      } catch (error) {
        const detail = `${collection}: ${error instanceof Error ? error.message : String(error)}`;
        failures.push(detail);
        console.error(`  ${detail}`);

        if (!keepGoingOnError) {
          refuse(
            "stopped at the first failing batch (pass --allow-errors to continue)"
          );
        }
      }
    }

    console.log(`  ${collection}: ${documents.length} document(s)`);
  }

  console.log(
    `\n${dryRun ? "would restore" : "restored"} ${restored}/${snapshot.documents} document(s) into ${emulatorHost}, ${failures.length} failure(s)`
  );

  if (restored !== snapshot.documents && !dryRun) {
    process.exit(1);
  }
}

const invokedDirectly = process.argv[1]?.endsWith("firestore-restore.ts");

if (invokedDirectly) {
  main().catch((error) => {
    console.error(
      `\nrestore failed: ${error instanceof Error ? error.message : String(error)}`
    );
    process.exit(1);
  });
}
