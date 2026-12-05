/**
 * Counter writes for a request mutation, in the same write as the request.
 *
 * The counters (`analytics/current`, `analyticsMonthly/*`, `analyticsCustomers/*`)
 * are seeded by migration 009. This module keeps them true as requests change:
 * given the document before and after a mutation, it computes the difference and
 * applies it as `FieldValue.increment` writes, so it needs no reads and can join
 * an existing transaction or batch.
 *
 * `increment` rather than absolute values is what makes concurrent mutations
 * safe — two admins moving different requests at once add two deltas instead of
 * overwriting each other with stale totals. It also means this must not be used
 * before the backfill has created `analytics/current`: increments on a missing
 * document produce a document with only the touched fields, not a summary.
 *
 * Counters hold numbers, not display identity. The scan used to pick a customer
 * name from whichever request document came first, which is not something a
 * write-side counter can reproduce; the dashboard resolves names from `users`
 * instead.
 */

import { FieldValue, type DocumentReference } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { captureServerError } from "@/lib/errorTracking";

/** The request fields the counters read; a Firestore snapshot's data fits. */
export interface CounterRequestData {
  status?: unknown;
  userId?: unknown;
  payment?: Record<string, unknown> | null;
  quote?: { breakdown?: Record<string, unknown> | null } | null;
  createdAt?: { toDate?: () => Date } | null;
  refundRequest?: { status?: unknown } | null;
  quoteRegenerationRequested?: unknown;
}

const PAID_STATUSES = new Set([
  "paid",
  "purchased",
  "warehouse_received",
  "ready_for_international_shipping",
  "packed",
  "shipped",
  "out_for_delivery",
  "delivered",
]);

const SUMMARY_DOC = "analytics/current";
const MONTHS_COLLECTION = "analyticsMonthly";
const CUSTOMERS_COLLECTION = "analyticsCustomers";

function numberOr(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function counterMonthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(
    2,
    "0"
  )}`;
}

/** What one request contributes to the counters. */
interface Contribution {
  status?: string;
  quoteReady: number;
  quoteUpdates: number;
  refundRequested: number;
  revenue: number;
  grossRevenue: number;
  serviceFees: number;
  productCost: number;
  shippingCost: number;
  paidOrders: number;
  month?: string;
  userId?: string;
}

function contribution(
  data: CounterRequestData | null | undefined
): Contribution {
  if (!data) {
    return {
      quoteReady: 0,
      quoteUpdates: 0,
      refundRequested: 0,
      revenue: 0,
      grossRevenue: 0,
      serviceFees: 0,
      productCost: 0,
      shippingCost: 0,
      paidOrders: 0,
    };
  }

  const status = text(data.status);
  const breakdown = data.quote?.breakdown ?? null;
  const grandTotal = numberOr(breakdown?.grandTotal);
  const paid = status !== undefined && PAID_STATUSES.has(status);

  const revenue = paid ? numberOr(data.payment?.amount ?? grandTotal) : 0;

  const created = paid ? data.createdAt?.toDate?.() : undefined;

  return {
    status,
    quoteReady: status === "review" && grandTotal > 0 ? 1 : 0,
    quoteUpdates:
      data.quoteRegenerationRequested === true &&
      status !== "rejected" &&
      status !== "refunded"
        ? 1
        : 0,
    refundRequested: data.refundRequest?.status === "requested" ? 1 : 0,
    revenue,
    grossRevenue: paid ? grandTotal : 0,
    serviceFees: paid ? numberOr(breakdown?.serviceFee) : 0,
    productCost: paid ? numberOr(breakdown?.productsTotal) : 0,
    shippingCost: paid
      ? numberOr(breakdown?.domesticShipping) +
        numberOr(breakdown?.internationalShipping)
      : 0,
    paidOrders: paid ? 1 : 0,
    ...(paid && created ? { month: counterMonthKey(created) } : {}),
    /*
     * The scan groups paid requests by `userId || "unknown"`, so a paid request
     * without an owner (an erased one) has to land in the same bucket here, or
     * the counters would drop revenue that the scan still reports.
     */
    ...(paid ? { userId: text(data.userId) ?? "unknown" } : {}),
  };
}

export interface RequestCounterDelta {
  /** +1 when the document came into existence, -1 when it was deleted. */
  totalRequests: number;
  statusFrom?: string;
  statusTo?: string;
  quoteReady: number;
  quoteUpdates: number;
  refundRequested: number;
  revenue: number;
  financials: {
    grossRevenue: number;
    serviceFees: number;
    productCost: number;
    shippingCost: number;
    paidOrders: number;
  };
  months: Record<string, number>;
  customers: Record<string, { revenue: number; requestCount: number }>;
}

/**
 * The counter difference between two versions of a request document.
 *
 * `before` is null for a creation and `after` is null for a delete, which is what
 * makes one function cover create, update and delete without special cases: the
 * delta is always `contribution(after) - contribution(before)`.
 */
export function requestCounterDelta(
  before: CounterRequestData | null | undefined,
  after: CounterRequestData | null | undefined
): RequestCounterDelta {
  const from = contribution(before);
  const to = contribution(after);

  const delta: RequestCounterDelta = {
    totalRequests: (after ? 1 : 0) - (before ? 1 : 0),
    quoteReady: to.quoteReady - from.quoteReady,
    quoteUpdates: to.quoteUpdates - from.quoteUpdates,
    refundRequested: to.refundRequested - from.refundRequested,
    revenue: to.revenue - from.revenue,
    financials: {
      grossRevenue: to.grossRevenue - from.grossRevenue,
      serviceFees: to.serviceFees - from.serviceFees,
      productCost: to.productCost - from.productCost,
      shippingCost: to.shippingCost - from.shippingCost,
      paidOrders: to.paidOrders - from.paidOrders,
    },
    months: {},
    customers: {},
  };

  if (from.status !== to.status) {
    if (from.status) delta.statusFrom = from.status;
    if (to.status) delta.statusTo = to.status;
  }

  if (from.month !== to.month) {
    if (from.month) delta.months[from.month] = -from.revenue;
    if (to.month) delta.months[to.month] = to.revenue;
  } else if (to.month && to.revenue !== from.revenue) {
    delta.months[to.month] = to.revenue - from.revenue;
  }

  if (from.userId !== to.userId) {
    if (from.userId) {
      delta.customers[from.userId] = {
        revenue: -from.revenue,
        requestCount: -from.paidOrders,
      };
    }
    if (to.userId) {
      delta.customers[to.userId] = {
        revenue: to.revenue,
        requestCount: to.paidOrders,
      };
    }
  } else if (to.userId && to.revenue !== from.revenue) {
    delta.customers[to.userId] = {
      revenue: to.revenue - from.revenue,
      requestCount: 0,
    };
  }

  return delta;
}

/**
 * The one method this needs from a `Transaction` or a `WriteBatch`.
 *
 * Spelled out instead of `Pick<Transaction | WriteBatch, "set">`: the union of
 * two overloaded `set` signatures is not callable, and both classes satisfy this
 * shape structurally.
 */
export interface CounterWriter {
  set(
    ref: DocumentReference,
    data: Record<string, unknown>,
    options: { merge: true }
  ): unknown;
}

/**
 * What one apply call did. Callers that do not care can ignore it; a caller that
 * wants to surface drift (or assert it in a test) can read it.
 */
export interface CounterApplyResult {
  /** False when the delta was not queued — because it failed, or was skipped. */
  applied: boolean;
  /** True when the write was deliberately not made because the counters are unbackfilled. */
  skipped?: boolean;
  /** The construction error, present when `applied` is false and not skipped. */
  error?: string;
}

/**
 * Whether `analytics/current` exists, as last observed.
 *
 * Increments are only correct once migration 009 has created the summary
 * document: on a missing document they produce a document containing just the
 * touched fields, which reads as a summary and is not one. That is not
 * hypothetical — a dev project was found holding three month documents and one
 * customer document with no summary, exactly this failure.
 *
 * So the writer asks whether the backfill has run. It cannot block the money path
 * on a read — a settlement is waiting — so the answer is cached and probed in the
 * background. Unknown is treated as ready, which is today's behaviour: the probe
 * only ever *stops* writes after it has positively seen the summary missing.
 */
const SUMMARY_PRESENCE_TTL_MS = 5 * 60 * 1000;

let summaryPresence: { ready: boolean; checkedAt: number } | null = null;

/** One report per process: a missing summary is one problem, not one per payment. */
let reportedMissingSummary = false;

function summaryIsKnownMissing(now: number): boolean {
  return (
    summaryPresence !== null &&
    !summaryPresence.ready &&
    now - summaryPresence.checkedAt < SUMMARY_PRESENCE_TTL_MS
  );
}

/** Refresh the cache off the critical path. Never throws. */
function probeSummaryPresence(now: number): void {
  if (
    summaryPresence !== null &&
    now - summaryPresence.checkedAt < SUMMARY_PRESENCE_TTL_MS
  ) {
    return;
  }

  try {
    void adminDb
      .doc(SUMMARY_DOC)
      .get()
      .then((snapshot) => {
        summaryPresence = { ready: snapshot.exists, checkedAt: Date.now() };
      })
      .catch(() => {
        // An unreadable probe is not evidence of absence: leave the cache alone.
      });
  } catch {
    // A client that cannot answer (a stub, a construction failure) must not
    // cost a settlement, so the probe is best-effort in every direction.
  }
}

function reportMissingSummary(): void {
  if (reportedMissingSummary) return;
  reportedMissingSummary = true;

  void captureServerError(
    new Error(
      `Analytics counters are not being written: ${SUMMARY_DOC} does not exist, so migration 009 has not been applied to this project.`
    ),
    {
      category: "payment-drift",
      severity: "warning",
      code: "ANALYTICS_NOT_BACKFILLED",
      fingerprint: "analytics-counters:not-backfilled",
      context: { summaryDoc: SUMMARY_DOC },
    }
  );
}

function summaryRef(): DocumentReference {
  return adminDb.doc(SUMMARY_DOC);
}

function monthRef(month: string): DocumentReference {
  return adminDb.collection(MONTHS_COLLECTION).doc(month);
}

function customerRef(userId: string): DocumentReference {
  return adminDb.collection(CUSTOMERS_COLLECTION).doc(userId);
}

/**
 * Apply a delta as increments, in the caller's transaction or batch.
 *
 * A delta that changes nothing writes nothing: most mutations (a shipping note, a
 * status history entry) do not move a counter, and an empty set of increments is
 * a write the dashboard would have to be billed for.
 *
 * Never throws. These writes share a commit with money movement — a settlement,
 * a refund, an erasure — so a counter that cannot be queued must not be allowed
 * to abort one. The failure is reported as counter drift instead: the dashboard
 * is a derived view, `scripts/check-analytics-drift.mjs` compares it against the
 * request collection, and a missed increment is repaired by the next parity
 * backfill. Losing a counter is a dashboard problem; losing a captured payment
 * is not.
 *
 * It also refuses to write once it has observed that `analytics/current` is
 * missing, because increments on a missing summary create month and customer
 * documents that look like counters and are not. Migration 009 rebuilds all of
 * it, so a skipped write costs nothing that cannot be recomputed.
 */
export function applyRequestCounterDelta(
  writer: CounterWriter,
  delta: RequestCounterDelta
): CounterApplyResult {
  const now = Date.now();

  /*
   * Skip rather than write into a half-initialised summary. A counter that is
   * never written is recoverable — migration 009 rebuilds the whole thing from
   * `requests` — whereas months and customers created as a side effect of
   * increments are indistinguishable from a real summary until someone verifies.
   */
  if (summaryIsKnownMissing(now)) {
    reportMissingSummary();
    return {
      applied: false,
      skipped: true,
      error: `${SUMMARY_DOC} does not exist`,
    };
  }

  probeSummaryPresence(now);

  try {
    applyDelta(writer, delta);
    return { applied: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    void captureServerError(
      new Error(`Analytics counters could not be written: ${message}`),
      {
        category: "payment-drift",
        severity: "warning",
        code: "ANALYTICS_COUNTER_DRIFT",
        // One fingerprint: a broken counter path is one incident, not one alert
        // per settled payment.
        fingerprint: "analytics-counters:apply",
        context: {
          error: message.slice(0, 200),
          months: Object.keys(delta.months).length,
          customers: Object.keys(delta.customers).length,
        },
      }
    );

    return { applied: false, error: message };
  }
}

function applyDelta(writer: CounterWriter, delta: RequestCounterDelta): void {
  const summary: Record<string, unknown> = {};

  if (delta.totalRequests !== 0) summary.totalRequests = delta.totalRequests;

  /*
   * Nested maps, not dotted keys. `set({ "financials.grossRevenue": x },
   * { merge: true })` stores a field *named* `financials.grossRevenue`, because
   * only `update()` reads dots as a path — so the incremental write and the
   * backfill (which writes nested objects) produced two different shapes of the
   * same document, and the nightly `--verify` reported drift after any
   * settlement. Same for `byStatus`.
   */
  if (delta.statusFrom || delta.statusTo) {
    const byStatus: Record<string, number> = {};
    if (delta.statusFrom) byStatus[delta.statusFrom] = -1;
    if (delta.statusTo) byStatus[delta.statusTo] = 1;
    summary.byStatus = byStatus;
  }

  for (const key of [
    "quoteReady",
    "quoteUpdates",
    "refundRequested",
    "revenue",
  ] as const) {
    if (delta[key] !== 0) summary[key] = delta[key];
  }

  const financials: Record<string, number> = {};
  for (const [key, value] of Object.entries(delta.financials)) {
    if (value !== 0) financials[key] = value;
  }
  if (Object.keys(financials).length > 0) summary.financials = financials;

  /*
   * `FieldValue.increment` has to sit on the leaf, so the transform is applied
   * depth-first: a nested map is walked, a number becomes an increment.
   */
  const increments = (
    value: Record<string, unknown>
  ): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        typeof entry === "number"
          ? FieldValue.increment(entry)
          : increments(entry as Record<string, unknown>),
      ])
    );

  if (Object.keys(summary).length > 0) {
    writer.set(summaryRef(), increments(summary), { merge: true });
  }

  for (const [month, amount] of Object.entries(delta.months)) {
    if (amount === 0) continue;
    writer.set(monthRef(month), increments({ revenue: amount }), {
      merge: true,
    });
  }

  for (const [userId, change] of Object.entries(delta.customers)) {
    const fields: Record<string, unknown> = {};
    if (change.revenue !== 0) fields.revenue = change.revenue;
    if (change.requestCount !== 0) fields.requestCount = change.requestCount;
    if (Object.keys(fields).length === 0) continue;
    writer.set(customerRef(userId), increments(fields), { merge: true });
  }
}
