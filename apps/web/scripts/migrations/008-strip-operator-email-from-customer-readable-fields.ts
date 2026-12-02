#!/usr/bin/env node
/**
 * Migration 008: strip the operator's email from customer-readable fields.
 *
 * Three copies of the acting administrator's email used to be written where
 * the customer who owns the document can read them from the client SDK:
 *
 *   1. `walletTransactions/{id}.createdByEmail` — every admin credit and
 *      refund copied the operator's email into the ledger row.
 *   2. `requests/{id}.partialRefundOffer.createdByEmail` — the offer object
 *      the SupportPanel and the customer's support card both read.
 *   3. `requests/{id}.partialRefunds[].createdByEmail` — one entry per
 *      completed partial refund.
 *
 * In every case the email — and the fact that it holds administrator rights —
 * was disclosed to the customer who owns the document, or to XSS on a page
 * they can open. Writers no longer set the field anywhere; this removes the
 * copies already written.
 *
 * Nothing else is touched: the actor's opaque uid (`createdBy`), amounts,
 * statuses and request links all stay, so reconciliation and the admin
 * SupportPanel keep working — the panel now resolves the operator's name
 * through the staff-only attribution endpoint instead of a stored email. The
 * email itself remains available to staff in `adminAuditLog`, which customers
 * cannot read.
 *
 * A rerun is cheap: a document with nothing left to strip is counted as clean.
 *
 * Run with:
 *   node --env-file=.env.production scripts/migrations/migration-runner.ts 008-strip-operator-email-from-customer-readable-fields --dry-run
 *   node --env-file=.env.production scripts/migrations/migration-runner.ts 008-strip-operator-email-from-customer-readable-fields
 */

import { FieldValue, type Firestore } from "firebase-admin/firestore";

export const name = "008-strip-operator-email-from-customer-readable-fields";

const BATCH_LIMIT = 450;

/** Returns the patch to apply, or null when the document is already clean. */
type Stripper = (
  data: Record<string, unknown>
) => Record<string, unknown> | null;

function walletTransactionPatch(
  data: Record<string, unknown>
): Record<string, unknown> | null {
  return "createdByEmail" in data
    ? { createdByEmail: FieldValue.delete() }
    : null;
}

function requestPatch(
  data: Record<string, unknown>
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};

  const offer = data.partialRefundOffer as Record<string, unknown> | undefined;
  if (offer && typeof offer === "object" && "createdByEmail" in offer) {
    patch["partialRefundOffer.createdByEmail"] = FieldValue.delete();
  }

  const refunds = data.partialRefunds as unknown;
  if (
    Array.isArray(refunds) &&
    refunds.some((entry) => "createdByEmail" in (entry ?? {}))
  ) {
    patch.partialRefunds = refunds.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const { createdByEmail: _stripped, ...rest } = entry as Record<
        string,
        unknown
      >;
      return rest;
    });
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

async function stripCollection(
  db: Firestore,
  collectionName: string,
  strip: Stripper,
  batchSize: number,
  dryRun: boolean
): Promise<{ processed: number; failed: number; stripped: number }> {
  let processed = 0;
  let failed = 0;
  let stripped = 0;
  let cursor: string | undefined;

  for (;;) {
    let query = db
      .collection(collectionName)
      .orderBy("__name__")
      .limit(batchSize);

    if (cursor) {
      query = query.startAfter(db.collection(collectionName).doc(cursor));
    }

    const page = await query.get();
    if (page.empty) break;

    for (const document of page.docs) {
      processed += 1;
      cursor = document.id;

      try {
        const patch = strip(document.data() ?? {});

        if (!patch) continue;

        stripped += 1;
        if (dryRun) continue;

        await document.ref.update(patch);
      } catch (error) {
        failed += 1;
        console.error(`[008] ${collectionName}/${document.id}: failed`, error);
      }
    }

    if (page.size < batchSize) break;
  }

  return { processed, failed, stripped };
}

export async function up(
  db: Firestore,
  batchSize: number = BATCH_LIMIT,
  dryRun = false
): Promise<{ processed: number; failed: number }> {
  let processed = 0;
  let failed = 0;

  const wallets = await stripCollection(
    db,
    "walletTransactions",
    walletTransactionPatch,
    batchSize,
    dryRun
  );
  console.log(
    `[008] walletTransactions: ${
      dryRun ? "would strip" : "stripped"
    } ${wallets.stripped} row(s), ${wallets.processed - wallets.stripped} already clean, ${wallets.failed} failed.`
  );

  const requests = await stripCollection(
    db,
    "requests",
    requestPatch,
    batchSize,
    dryRun
  );
  console.log(
    `[008] requests: ${dryRun ? "would strip" : "stripped"} ${requests.stripped} document(s), ${
      requests.processed - requests.stripped
    } already clean, ${requests.failed} failed.`
  );

  processed = wallets.processed + requests.processed;
  failed = wallets.failed + requests.failed;

  console.log(
    `[008] ${dryRun ? "would strip" : "stripped"} email copies from ${failed ? "some" : "all"} targets; ${processed} document(s) processed.`
  );

  return { processed, failed };
}
