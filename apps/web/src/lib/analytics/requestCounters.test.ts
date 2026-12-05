import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    doc: (path: string) => ({ id: path, set: mocks.set }),
    collection: () => ({
      doc: (id: string) => ({ id, set: mocks.set }),
    }),
  },
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { increment: (value: number) => `inc:${value}` },
}));

import {
  applyRequestCounterDelta,
  requestCounterDelta,
  type CounterRequestData,
} from "./requestCounters";

const writer = { set: mocks.set } as never;

const at = (iso: string) => ({ toDate: () => new Date(iso) });

const awaitingPayment: CounterRequestData = {
  status: "awaiting_payment",
  userId: "u1",
  createdAt: at("2026-01-15T00:00:00Z"),
};

const paid: CounterRequestData = {
  status: "paid",
  userId: "u1",
  createdAt: at("2026-01-15T00:00:00Z"),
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
};

const written = (id: string) => {
  const call = mocks.set.mock.calls.find(
    ([ref]) => (ref as { id: string }).id === id
  );
  if (!call) throw new Error(`nothing written to ${id}`);
  return call[1] as Record<string, unknown>;
};

beforeEach(() => {
  mocks.set.mockReset();
});

describe("requestCounterDelta", () => {
  it("counts a creation without counting it as revenue", () => {
    const delta = requestCounterDelta(null, {
      status: "submitted",
      userId: "u1",
    });

    expect(delta.totalRequests).toBe(1);
    expect(delta.statusTo).toBe("submitted");
    expect(delta.statusFrom).toBeUndefined();
    expect(delta.revenue).toBe(0);
    expect(delta.customers).toEqual({});
  });

  it("moves one status bucket and adds the money when a request is paid", () => {
    const delta = requestCounterDelta(awaitingPayment, paid);

    expect(delta.totalRequests).toBe(0);
    expect(delta.statusFrom).toBe("awaiting_payment");
    expect(delta.statusTo).toBe("paid");
    expect(delta.revenue).toBe(120);
    expect(delta.financials).toEqual({
      grossRevenue: 100,
      serviceFees: 10,
      productCost: 80,
      shippingCost: 10,
      paidOrders: 1,
    });
    expect(delta.months).toEqual({ "2026-01": 120 });
    expect(delta.customers).toEqual({ u1: { revenue: 120, requestCount: 1 } });
  });

  it("adjusts revenue without touching counts when a paid quote changes", () => {
    const delta = requestCounterDelta(paid, {
      ...paid,
      payment: { amount: 90 },
      quote: { breakdown: { grandTotal: 90, serviceFee: 9 } },
    });

    expect(delta.totalRequests).toBe(0);
    expect(delta.statusFrom).toBeUndefined();
    expect(delta.revenue).toBe(-30);
    expect(delta.financials.grossRevenue).toBe(-10);
    expect(delta.financials.serviceFees).toBe(-1);
    expect(delta.months).toEqual({ "2026-01": -30 });
    expect(delta.customers).toEqual({ u1: { revenue: -30, requestCount: 0 } });
  });

  it("reverses the contribution when a request is deleted", () => {
    const delta = requestCounterDelta(paid, null);

    expect(delta.totalRequests).toBe(-1);
    expect(delta.statusFrom).toBe("paid");
    expect(delta.statusTo).toBeUndefined();
    expect(delta.revenue).toBe(-120);
    expect(delta.months).toEqual({ "2026-01": -120 });
    expect(delta.customers).toEqual({
      u1: { revenue: -120, requestCount: -1 },
    });
  });

  it("counts the quote and refund flags only while they hold", () => {
    const review = requestCounterDelta(
      { status: "submitted" },
      {
        status: "review",
        quote: { breakdown: { grandTotal: 50 } },
        refundRequest: { status: "requested" },
        quoteRegenerationRequested: true,
      }
    );

    expect(review.quoteReady).toBe(1);
    expect(review.quoteUpdates).toBe(1);
    expect(review.refundRequested).toBe(1);
  });
});

describe("applyRequestCounterDelta", () => {
  it("writes the summary as increments, mixed with the request update", () => {
    applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );

    expect(written("analytics/current")).toEqual({
      "byStatus.awaiting_payment": "inc:-1",
      "byStatus.paid": "inc:1",
      revenue: "inc:120",
      "financials.grossRevenue": "inc:100",
      "financials.serviceFees": "inc:10",
      "financials.productCost": "inc:80",
      "financials.shippingCost": "inc:10",
      "financials.paidOrders": "inc:1",
    });
    expect(written("2026-01")).toEqual({ revenue: "inc:120" });
    expect(written("u1")).toEqual({
      revenue: "inc:120",
      requestCount: "inc:1",
    });
  });

  it("writes nothing when the mutation does not move a counter", () => {
    // An admin renaming a note changes no counter: same fields, fresh object.
    applyRequestCounterDelta(writer, requestCounterDelta(paid, { ...paid }));

    expect(mocks.set).not.toHaveBeenCalled();
  });
});
