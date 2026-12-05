/**
 * Analytics counters, recomputed from `requests`.
 *
 * `GET /api/admin/analytics` scans up to 10,000 request documents per cache
 * miss. The replacement is three small documents — `analytics/current`,
 * `analyticsMonthly/{YYYY-MM}` and `analyticsCustomers/{uid}` — and this module
 * is the definition of what they must contain, computed from the source of
 * truth. The backfill writes it; the parity check compares it against what is
 * stored.
 *
 * Every number mirrors the route's current arithmetic: the same paid statuses,
 * the same two revenue definitions (the headline and monthly series prefer
 * `payment.amount` and fall back to the quote's grand total, while the financial
 * breakdown sums the quote's grand total), the same UTC month keys, and the same
 * "first document wins" customer name and email. That is deliberate: the route
 * may only switch to counters once the backfill agrees with the scan it
 * replaces. Collapsing the two revenue definitions is a later, visible change.
 *
 * This file lives under `scripts/` while nothing in `src/` imports it yet;
 * `check:orphan-modules` only considers `src/` modules with no importer, so
 * moving it into `src/` before the route reads counters keeps that gate honest.
 */

import type { Firestore } from "firebase-admin/firestore";

import { REQUEST_STATUS } from "../../src/features/requests/services/requestStatus.ts";

/** Bumped when the stored shape changes; the parity check reports a mismatch. */
export const ANALYTICS_COUNTERS_VERSION = 1;

/**
 * A request counts as revenue only once it is paid — the same set the route
 * uses. `submitted`, `review` and `awaiting_payment` are pipeline, not money.
 */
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

/** The request fields the counters read; everything else is noise here. */
export interface AnalyticsRequest {
  id: string;
  status?: string;
  userId?: string;
  customerName?: string;
  email?: string;
  payment?: { amount?: number };
  quote?: {
    breakdown?: {
      grandTotal?: number;
      serviceFee?: number;
      productsTotal?: number;
      domesticShipping?: number;
      internationalShipping?: number;
    };
  };
  createdAt?: { toDate?: () => Date };
  refundRequest?: { status?: string };
  quoteRegenerationRequested?: boolean;
}

export interface AnalyticsSummary {
  schemaVersion: number;
  totalRequests: number;
  /** Every workflow status, with zeros, so the shape does not depend on data. */
  byStatus: Record<string, number>;
  quoteReady: number;
  quoteUpdates: number;
  refundRequested: number;
  /** The headline/monthly revenue: `payment.amount ?? quote.breakdown.grandTotal`. */
  revenue: number;
  financials: {
    /** Sum of `quote.breakdown.grandTotal` over paid requests on its own. */
    grossRevenue: number;
    serviceFees: number;
    productCost: number;
    shippingCost: number;
    paidOrders: number;
    averageOrderValue: number;
  };
}

export interface AnalyticsMonth {
  month: string;
  revenue: number;
}

/**
 * Numbers only. A display name cannot be reproduced here: the scan picked it
 * from whichever request document came first, and a write-side counter has no
 * "first" to agree on. The dashboard resolves names from `users` instead.
 */
export interface AnalyticsCustomer {
  userId: string;
  revenue: number;
  requestCount: number;
}

export interface AnalyticsCounters {
  summary: AnalyticsSummary;
  monthly: AnalyticsMonth[];
  customers: AnalyticsCustomer[];
}

/** Stored documents as they were read back; the summary may be absent. */
export interface StoredAnalyticsCounters {
  summary?: AnalyticsSummary;
  monthly: AnalyticsMonth[];
  customers: AnalyticsCustomer[];
}

/** `YYYY-MM`, UTC, independent of locale and of the current year. */
export function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(
    2,
    "0"
  )}`;
}

function requestRevenue(request: AnalyticsRequest): number {
  return request.payment?.amount ?? request.quote?.breakdown?.grandTotal ?? 0;
}

export function emptyAnalyticsSummary(): AnalyticsSummary {
  const byStatus: Record<string, number> = {};
  for (const status of Object.values(REQUEST_STATUS)) byStatus[status] = 0;

  return {
    schemaVersion: ANALYTICS_COUNTERS_VERSION,
    totalRequests: 0,
    byStatus,
    quoteReady: 0,
    quoteUpdates: 0,
    refundRequested: 0,
    revenue: 0,
    financials: {
      grossRevenue: 0,
      serviceFees: 0,
      productCost: 0,
      shippingCost: 0,
      paidOrders: 0,
      averageOrderValue: 0,
    },
  };
}

/**
 * Rolls requests into counters page by page.
 *
 * The backfill scans tens of thousands of documents; holding them all in memory
 * to compute one object is avoidable, so the accumulator is the primitive and
 * `computeAnalyticsCounters` is the convenience wrapper tests use.
 */
export function createCountersAccumulator(): {
  add: (requests: readonly AnalyticsRequest[]) => void;
  result: () => AnalyticsCounters;
} {
  const summary = emptyAnalyticsSummary();
  const months = new Map<string, number>();
  const customers = new Map<string, AnalyticsCustomer>();

  function addRequest(request: AnalyticsRequest): void {
    const status = request.status ?? "";
    if (status) summary.byStatus[status] = (summary.byStatus[status] ?? 0) + 1;

    const breakdown = request.quote?.breakdown;

    if (status === "review" && (breakdown?.grandTotal ?? 0) > 0) {
      summary.quoteReady += 1;
    }

    if (
      request.quoteRegenerationRequested === true &&
      status !== "rejected" &&
      status !== "refunded"
    ) {
      summary.quoteUpdates += 1;
    }

    if (request.refundRequest?.status === "requested") {
      summary.refundRequested += 1;
    }

    if (!PAID_STATUSES.has(status)) return;

    const revenue = requestRevenue(request);
    summary.revenue += revenue;

    summary.financials.paidOrders += 1;
    summary.financials.grossRevenue += breakdown?.grandTotal ?? 0;
    summary.financials.serviceFees += breakdown?.serviceFee ?? 0;
    summary.financials.productCost += breakdown?.productsTotal ?? 0;
    summary.financials.shippingCost +=
      (breakdown?.domesticShipping ?? 0) +
      (breakdown?.internationalShipping ?? 0);

    const created = request.createdAt?.toDate?.();
    if (created) {
      const key = monthKey(created);
      months.set(key, (months.get(key) ?? 0) + revenue);
    }

    const userId = request.userId || "unknown";
    const existing = customers.get(userId) ?? {
      userId,
      revenue: 0,
      requestCount: 0,
    };
    customers.set(userId, {
      ...existing,
      revenue: existing.revenue + revenue,
      requestCount: existing.requestCount + 1,
    });
  }

  return {
    add(requests) {
      for (const request of requests) {
        summary.totalRequests += 1;
        addRequest(request);
      }
    },
    result() {
      summary.financials.averageOrderValue =
        summary.financials.paidOrders === 0
          ? 0
          : Math.round(
              (summary.financials.grossRevenue /
                summary.financials.paidOrders) *
                100
            ) / 100;

      return {
        summary,
        monthly: [...months.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, revenue]) => ({ month, revenue })),
        customers: [...customers.values()].sort(
          (a, b) => b.revenue - a.revenue || a.userId.localeCompare(b.userId)
        ),
      };
    },
  };
}

export function computeAnalyticsCounters(
  requests: readonly AnalyticsRequest[]
): AnalyticsCounters {
  const accumulator = createCountersAccumulator();
  accumulator.add(requests);
  return accumulator.result();
}

/**
 * Fields that are not compared, because they are derived rather than counted.
 *
 * `updatedAt` is metadata. `averageOrderValue` is gross revenue over paid
 * orders: the backfill computes it from a full scan, while an incremental
 * settlement can only move the two numbers it is a ratio of. Comparing it would
 * report drift on every settlement whose revenue moved — a nightly alarm that
 * fires on correct arithmetic, and the fastest way to teach someone to ignore
 * the alarm.
 */
const DERIVED_KEYS = new Set(["updatedAt", "averageOrderValue"]);

function show(value: unknown): string {
  return value === undefined ? "missing" : JSON.stringify(value);
}

function diffRecords(
  prefix: string,
  stored: unknown,
  computed: unknown,
  drift: string[]
): void {
  const storedIsObject = stored !== null && typeof stored === "object";
  const computedIsObject = computed !== null && typeof computed === "object";

  if (!storedIsObject || !computedIsObject) {
    if (show(stored) !== show(computed)) {
      drift.push(
        `${prefix}: stored ${show(stored)}, computed ${show(computed)}`
      );
    }
    return;
  }

  const keys = new Set([
    ...Object.keys(stored as Record<string, unknown>),
    ...Object.keys(computed as Record<string, unknown>),
  ]);

  for (const key of [...keys].sort()) {
    if (DERIVED_KEYS.has(key)) continue;
    diffRecords(
      prefix ? `${prefix}.${key}` : key,
      (stored as Record<string, unknown>)[key],
      (computed as Record<string, unknown>)[key],
      drift
    );
  }
}

/**
 * Every difference between stored counters and a fresh scan, as readable lines.
 *
 * Bidirectional on purpose: a stored month or customer that the scan no longer
 * produces is drift too, not something to ignore because the scan is a subset.
 * `updatedAt` is metadata and never compared.
 */
export function diffAnalyticsCounters(
  stored: StoredAnalyticsCounters,
  computed: AnalyticsCounters
): string[] {
  const drift: string[] = [];

  if (!stored.summary) {
    drift.push("analytics/current: missing");
  } else {
    diffRecords("summary", stored.summary, computed.summary, drift);
  }

  const storedMonths = new Map(stored.monthly.map((row) => [row.month, row]));
  for (const month of computed.monthly) {
    const before = storedMonths.get(month.month);
    if (!before) {
      drift.push(`analyticsMonthly/${month.month}: missing`);
      continue;
    }
    diffRecords(`analyticsMonthly/${month.month}`, before, month, drift);
    storedMonths.delete(month.month);
  }
  for (const month of storedMonths.keys()) {
    drift.push(`analyticsMonthly/${month}: stored, not produced by the scan`);
  }

  const storedCustomers = new Map(
    stored.customers.map((row) => [row.userId, row])
  );
  for (const customer of computed.customers) {
    const before = storedCustomers.get(customer.userId);
    if (!before) {
      drift.push(`analyticsCustomers/${customer.userId}: missing`);
      continue;
    }
    diffRecords(
      `analyticsCustomers/${customer.userId}`,
      before,
      customer,
      drift
    );
    storedCustomers.delete(customer.userId);
  }
  for (const userId of storedCustomers.keys()) {
    drift.push(
      `analyticsCustomers/${userId}: stored, not produced by the scan`
    );
  }

  return drift;
}

/**
 * Pages through every request by document name — the one order that needs no
 * composite index and cannot skip or repeat a document while the backfill runs.
 *
 * `/api/admin/analytics` reads at most 10,000 documents; this deliberately does
 * not, because a truncated backfill would declare itself exact.
 */
export async function scanRequests(
  db: Firestore,
  batchSize: number,
  onPage: (requests: AnalyticsRequest[]) => void
): Promise<number> {
  let scanned = 0;
  let cursor: string | undefined;

  for (;;) {
    let query = db.collection("requests").orderBy("__name__").limit(batchSize);

    if (cursor) {
      query = query.startAfter(db.collection("requests").doc(cursor));
    }

    const page = await query.get();
    if (page.empty) break;

    onPage(
      page.docs.map(
        (doc) => ({ id: doc.id, ...doc.data() }) as AnalyticsRequest
      )
    );

    scanned += page.size;
    cursor = page.docs.at(-1)?.id;

    if (page.size < batchSize) break;
  }

  return scanned;
}
