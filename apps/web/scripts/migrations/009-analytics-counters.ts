#!/usr/bin/env node
/**
 * Migration 009: seed the analytics counters from `requests`.
 *
 * `GET /api/admin/analytics` reads up to 10,000 request documents per cache
 * miss because it has nowhere else to get its numbers. This migration computes
 * those numbers once and stores them in three small documents —
 * `analytics/current`, `analyticsMonthly/{YYYY-MM}` and
 * `analyticsCustomers/{uid}` — using the same arithmetic the route uses today
 * (`scripts/lib/analytics-counters.ts`).
 *
 * The route still scans. It may only read counters once this backfill is
 * provably equal to a fresh scan, so the migration carries its own parity check:
 *
 *   node --env-file=.env.production scripts/migrations/migration-runner.ts 009-analytics-counters --dry-run --verify
 *
 * `--verify` recomputes from `requests`, compares every field, month and
 * customer against what is stored, and exits 1 on any difference — including a
 * stored document the scan no longer produces. It is read-only and stays usable
 * after the migration has been applied, because the runner allows dry runs of
 * applied migrations.
 *
 * Writes are absolute (`set`), never increments, so a partial run cannot
 * double-count if the same migration is somehow executed twice. Like 007, this
 * is forward-only: the runner refuses a second `up` once it is recorded, and a
 * rebuild would be a new migration rather than a rollback. `--dry-run` on the
 * applied migration still prints how many fields differ from a fresh scan, which
 * is enough to know whether a rebuild is needed.
 */

import type { Firestore } from "firebase-admin/firestore";

import {
  createCountersAccumulator,
  diffAnalyticsCounters,
  scanRequests,
  type AnalyticsCounters,
  type AnalyticsCustomer,
  type AnalyticsMonth,
  type StoredAnalyticsCounters,
} from "../lib/analytics-counters.ts";

export const name = "009-analytics-counters";

const BATCH_LIMIT = 500;
const SUMMARY_DOC = "analytics/current";
const MONTHS_COLLECTION = "analyticsMonthly";
const CUSTOMERS_COLLECTION = "analyticsCustomers";

async function readStored(db: Firestore): Promise<StoredAnalyticsCounters> {
  const summary = await db.doc(SUMMARY_DOC).get();
  const monthly = await db.collection(MONTHS_COLLECTION).get();
  const customers = await db.collection(CUSTOMERS_COLLECTION).get();

  return {
    summary: summary.exists
      ? (summary.data() as StoredAnalyticsCounters["summary"])
      : undefined,
    /*
     * The document id is the key. A settlement increments `revenue` on a month
     * document without repeating the month on the document itself, so reading
     * the field alone made every incrementally-written row look like
     * `analyticsMonthly/undefined` — drift reported on correct counters.
     */
    monthly: monthly.docs.map(
      (doc) => ({ ...doc.data(), month: doc.id }) as AnalyticsMonth
    ),
    customers: customers.docs.map(
      (doc) => ({ ...doc.data(), userId: doc.id }) as AnalyticsCustomer
    ),
  };
}

function report(drift: string[]): string {
  const shown = drift.slice(0, 20).join("\n");
  const rest =
    drift.length > 20 ? `\n…and ${drift.length - 20} more difference(s)` : "";
  return `${shown}${rest}`;
}

/**
 * Recompute from `requests` and compare with what is stored. Read-only.
 *
 * Exported rather than living behind the CLI flag so the parity check is a
 * function a test can call, not only a command someone remembers to run.
 */
export async function verify(
  db: Firestore,
  batchSize: number = BATCH_LIMIT
): Promise<{
  scanned: number;
  computed: AnalyticsCounters;
  stored: StoredAnalyticsCounters;
  drift: string[];
}> {
  const accumulator = createCountersAccumulator();
  const scanned = await scanRequests(db, batchSize, (page) =>
    accumulator.add(page)
  );
  const computed = accumulator.result();
  const stored = await readStored(db);

  return {
    scanned,
    computed,
    stored,
    drift: diffAnalyticsCounters(stored, computed),
  };
}

export async function up(
  db: Firestore,
  batchSize: number = BATCH_LIMIT,
  dryRun = false
): Promise<{ processed: number; failed: number }> {
  const { scanned, computed, stored, drift } = await verify(db, batchSize);

  if (process.argv.includes("--verify")) {
    if (!stored.summary) {
      throw new Error(
        `[009] ${SUMMARY_DOC} is missing — run the backfill before verifying.`
      );
    }

    if (drift.length > 0) {
      throw new Error(
        `[009] counters drifted from a fresh scan of ${scanned} request(s) ` +
          `(${drift.length} difference(s)):\n${report(drift)}`
      );
    }

    console.log(
      `[009] counters match a fresh scan of ${scanned} request(s): ` +
        `${computed.monthly.length} month(s), ${computed.customers.length} customer(s).`
    );
    return { processed: scanned, failed: 0 };
  }

  if (dryRun) {
    console.log(
      `[009] would write ${SUMMARY_DOC}, ${computed.monthly.length} month(s) ` +
        `and ${computed.customers.length} customer(s) from ${scanned} request(s); ` +
        `${drift.length} difference(s) from the stored counters.`
    );
    return { processed: scanned, failed: 0 };
  }

  await db.doc(SUMMARY_DOC).set({ ...computed.summary, updatedAt: new Date() });

  for (const month of computed.monthly) {
    await db.collection(MONTHS_COLLECTION).doc(month.month).set(month);
  }
  for (const customer of computed.customers) {
    await db
      .collection(CUSTOMERS_COLLECTION)
      .doc(customer.userId)
      .set(customer);
  }

  /* A month or customer the scan no longer produces is drift, so remove it. */
  const computedMonths = new Set(computed.monthly.map((month) => month.month));
  const computedCustomers = new Set(
    computed.customers.map((customer) => customer.userId)
  );
  let removed = 0;

  for (const doc of (await db.collection(MONTHS_COLLECTION).get()).docs) {
    if (computedMonths.has(doc.id)) continue;
    await doc.ref.delete();
    removed += 1;
  }
  for (const doc of (await db.collection(CUSTOMERS_COLLECTION).get()).docs) {
    if (computedCustomers.has(doc.id)) continue;
    await doc.ref.delete();
    removed += 1;
  }

  console.log(
    `[009] wrote ${SUMMARY_DOC}, ${computed.monthly.length} month(s) and ` +
      `${computed.customers.length} customer(s) from ${scanned} request(s); ` +
      `${removed} stale document(s) removed.`
  );

  return { processed: scanned, failed: 0 };
}
