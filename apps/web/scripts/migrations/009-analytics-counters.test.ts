/**
 * Migration 009: analytics counters backfill and parity check.
 *
 * The fake models exactly what the migration touches — a paged `__name__`
 * query over `requests`, `get`/`set`/`delete` on three document sets — so the
 * assertions describe the stored numbers rather than SDK call shapes.
 */

import { describe, expect, it } from "vitest";

import {
  computeAnalyticsCounters,
  scanRequests,
} from "../lib/analytics-counters";
import { name, up, verify } from "./009-analytics-counters";

type Doc = Record<string, unknown>;

function fakeDb(seed: Record<string, Record<string, Doc>> = {}) {
  const store = new Map<string, Map<string, Doc>>(
    Object.entries(seed).map(([collection, docs]) => [
      collection,
      new Map(Object.entries(docs)),
    ])
  );

  const collectionDocs = (collection: string): Map<string, Doc> => {
    let docs = store.get(collection);
    if (!docs) {
      docs = new Map();
      store.set(collection, docs);
    }
    return docs;
  };

  const docRef = (collection: string, id: string) => ({
    id,
    get: async () => ({
      exists: collectionDocs(collection).has(id),
      data: () => collectionDocs(collection).get(id),
    }),
    set: async (data: Doc) => {
      collectionDocs(collection).set(id, { ...data });
    },
    delete: async () => {
      collectionDocs(collection).delete(id);
    },
  });

  const collectionRef = (collection: string) => {
    let pageSize = Infinity;
    let after: string | undefined;

    const query = {
      orderBy: () => query,
      limit: (size: number) => {
        pageSize = size;
        return query;
      },
      startAfter: (ref: { id: string }) => {
        after = ref.id;
        return query;
      },
      doc: (id: string) => docRef(collection, id),
      get: async () => {
        const ids = [...collectionDocs(collection).keys()].sort();
        const start = after ? ids.indexOf(after) + 1 : 0;
        const picked = ids.slice(start, start + pageSize);

        return {
          empty: picked.length === 0,
          size: picked.length,
          docs: picked.map((id) => ({
            id,
            data: () => collectionDocs(collection).get(id),
            ref: docRef(collection, id),
          })),
        };
      },
    };

    return query;
  };

  return {
    collection: collectionRef,
    doc: (path: string) => {
      const [collection, id] = path.split("/");
      return docRef(collection, id);
    },
    state: (collection: string) => collectionDocs(collection),
  };
}

const at = (iso: string) => ({ toDate: () => new Date(iso) });

const PAID = {
  id: "r1",
  status: "paid",
  userId: "u1",
  customerName: "Ada",
  email: "ada@example.com",
  payment: { amount: 120 },
  quote: {
    breakdown: {
      grandTotal: 100,
      serviceFee: 10,
      productsTotal: 80,
      domesticShipping: 5,
      internationalShipping: 5,
    },
  },
  createdAt: at("2026-01-15T00:00:00Z"),
};

const DELIVERED = {
  id: "r2",
  status: "delivered",
  userId: "u1",
  customerName: "Ada (renamed)",
  email: "ada2@example.com",
  quote: {
    breakdown: {
      grandTotal: 200,
      serviceFee: 20,
      productsTotal: 160,
      domesticShipping: 10,
      internationalShipping: 10,
    },
  },
  createdAt: at("2026-02-02T00:00:00Z"),
};

describe("009-analytics-counters", () => {
  it("counts statuses and money the way the route does", () => {
    const counters = computeAnalyticsCounters([
      PAID,
      DELIVERED,
      // Review with a priced quote: that is "quote ready", not just "review".
      {
        id: "r3",
        status: "review",
        userId: "u2",
        quote: { breakdown: { grandTotal: 50 } },
      },
      // Review without a quote does not count as quote ready.
      { id: "r4", status: "review", userId: "u3" },
      // Terminal request: its quote-update flag and refund flag still count,
      // but nothing about it is revenue.
      {
        id: "r5",
        status: "rejected",
        userId: "u4",
        quoteRegenerationRequested: true,
        refundRequest: { status: "requested" },
      },
    ]);

    expect(counters.summary.totalRequests).toBe(5);
    expect(counters.summary.byStatus.paid).toBe(1);
    expect(counters.summary.byStatus.delivered).toBe(1);
    expect(counters.summary.byStatus.review).toBe(2);
    // Every status is present with a zero, so the stored shape is stable.
    expect(counters.summary.byStatus.submitted).toBe(0);
    expect(counters.summary.quoteReady).toBe(1);
    expect(counters.summary.refundRequested).toBe(1);

    // Payment amount wins over the quote total; the delivered request has no
    // payment, so its quote total is used.
    expect(counters.summary.revenue).toBe(320);
    expect(counters.summary.financials).toEqual({
      grossRevenue: 300,
      serviceFees: 30,
      productCost: 240,
      shippingCost: 30,
      paidOrders: 2,
      averageOrderValue: 150,
    });

    expect(counters.monthly).toEqual([
      { month: "2026-01", revenue: 120 },
      { month: "2026-02", revenue: 200 },
    ]);

    // Numbers only: display identity comes from `users`, because "first
    // document wins" is not reproducible on the write side.
    expect(counters.customers).toEqual([
      { userId: "u1", revenue: 320, requestCount: 2 },
    ]);
  });

  it("counts a quote-update flag only while the request can still change", () => {
    const counters = computeAnalyticsCounters([
      { id: "a", status: "awaiting_payment", quoteRegenerationRequested: true },
      { id: "b", status: "refunded", quoteRegenerationRequested: true },
      { id: "c", status: "rejected", quoteRegenerationRequested: true },
    ]);

    expect(counters.summary.quoteUpdates).toBe(1);
  });

  it("pages through every request and never repeats one", async () => {
    const requests = Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [
        `r${index}`,
        { id: `r${index}`, status: "submitted" },
      ])
    );
    const db = fakeDb({ requests });
    const seen: string[] = [];

    const scanned = await scanRequests(db as never, 2, (page) => {
      for (const request of page) seen.push(request.id);
    });

    expect(scanned).toBe(5);
    expect(seen).toEqual(["r0", "r1", "r2", "r3", "r4"]);
  });

  it("writes the counters and removes documents the scan no longer produces", async () => {
    const db = fakeDb({
      requests: { r1: PAID, r2: DELIVERED },
      analyticsMonthly: { "2025-12": { month: "2025-12", revenue: 999 } },
      analyticsCustomers: {
        ghost: { userId: "ghost", revenue: 999, requestCount: 1 },
      },
    });

    const result = await up(db as never, 100, false);

    expect(result).toEqual({ processed: 2, failed: 0 });
    expect(db.state("analytics").get("current")).toMatchObject({
      totalRequests: 2,
      revenue: 320,
    });
    expect([...db.state("analyticsMonthly").keys()]).toEqual([
      "2026-01",
      "2026-02",
    ]);
    expect([...db.state("analyticsCustomers").keys()]).toEqual(["u1"]);

    // The fresh write is exactly what a fresh scan computes.
    expect((await verify(db as never)).drift).toEqual([]);
    expect(name).toBe("009-analytics-counters");
  });

  it("writes nothing in a dry run", async () => {
    const db = fakeDb({ requests: { r1: PAID } });

    const result = await up(db as never, 100, true);

    expect(result).toEqual({ processed: 1, failed: 0 });
    expect(db.state("analytics").size).toBe(0);
    expect(db.state("analyticsMonthly").size).toBe(0);
  });

  it("reports drift by field when the source gains a request", async () => {
    const db = fakeDb({ requests: { r1: PAID } });
    await up(db as never, 100, false);

    db.state("requests").set("r2", DELIVERED);

    const { drift } = await verify(db as never);

    expect(drift.join("\n")).toContain("summary.totalRequests");
    expect(drift.join("\n")).toContain("analyticsCustomers/u1");
  });

  it("reports drift when a stored counter has been edited", async () => {
    const db = fakeDb({ requests: { r1: PAID } });
    await up(db as never, 100, false);

    const stored = db.state("analytics").get("current");
    if (!stored) throw new Error("summary was not written");
    stored.revenue = 999;

    const { drift } = await verify(db as never);

    expect(drift).toEqual(["summary.revenue: stored 999, computed 120"]);
  });

  it("takes a month's and a customer's key from the document id", async () => {
    /*
     * A settlement increments `revenue` on a month document without repeating
     * the month inside it, so a reader that trusts only `data()` sees every such
     * row as `analyticsMonthly/undefined` and reports the drift this whole
     * check exists to avoid: an alarm on correct counters.
     */
    const db = fakeDb({ requests: { r1: PAID } });
    await up(db as never, 100, false);

    const month = db.state("analyticsMonthly").get("2026-01");
    const customer = db.state("analyticsCustomers").get("u1");
    if (!month || !customer) throw new Error("counters were not written");
    delete month.month;
    delete customer.userId;

    const { drift } = await verify(db as never);

    expect(drift).toEqual([]);
  });

  it("does not report a stale average order value as drift", async () => {
    /*
     * The average is gross revenue over paid orders: the scan can always
     * recompute it, while an incremental settlement can only move the two
     * numbers it is a ratio of. Comparing it would fire on every settlement.
     */
    const db = fakeDb({ requests: { r1: PAID } });
    await up(db as never, 100, false);

    const stored = db.state("analytics").get("current");
    if (!stored) throw new Error("summary was not written");
    const financials = stored.financials as Doc;
    financials.averageOrderValue = 1;

    const { drift } = await verify(db as never);

    expect(drift).toEqual([]);
  });
});
