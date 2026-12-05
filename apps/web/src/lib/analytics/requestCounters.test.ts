import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  getSummary: vi.fn(),
  captureServerError: vi.fn(),
  /** Flips the reference builders into the failure the payments once hit. */
  refFactoryThrows: false,
  /** What the summary probe finds. */
  summaryExists: true,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    doc: (path: string) => {
      if (mocks.refFactoryThrows)
        throw new Error("adminDb.doc is not a function");
      return { id: path, set: mocks.set, get: mocks.getSummary };
    },
    collection: () => ({
      doc: (id: string) => {
        if (mocks.refFactoryThrows)
          throw new Error("adminDb.doc is not a function");
        return { id, set: mocks.set };
      },
    }),
  },
}));

vi.mock("@/lib/errorTracking", () => ({
  captureServerError: mocks.captureServerError,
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
  mocks.captureServerError.mockReset().mockResolvedValue(undefined);
  mocks.refFactoryThrows = false;
  mocks.summaryExists = true;
  mocks.getSummary
    .mockReset()
    .mockImplementation(async () => ({ exists: mocks.summaryExists }));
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
      // Nested maps, the shape the backfill writes: a dotted key would be stored
      // as a field whose *name* contains a dot, and the nightly verifier would
      // then report drift after every settlement.
      byStatus: { awaiting_payment: "inc:-1", paid: "inc:1" },
      revenue: "inc:120",
      financials: {
        grossRevenue: "inc:100",
        serviceFees: "inc:10",
        productCost: "inc:80",
        shippingCost: "inc:10",
        paidOrders: "inc:1",
      },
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

  /*
   * The counters share a commit with money movement. A reference that cannot be
   * built used to throw straight through the settlement transaction and turn a
   * captured PayPal payment into a 500 — which is exactly how 15 payment tests
   * went red. A counter is a derived view; it must never be able to abort money.
   */
  it("returns applied: false instead of throwing when a reference cannot be built", () => {
    mocks.refFactoryThrows = true;

    const result = applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );

    expect(result.applied).toBe(false);
    expect(result.error).toContain("adminDb.doc is not a function");
  });

  it("reports the drift once, under one fingerprint, without alerting per payment", () => {
    mocks.refFactoryThrows = true;

    applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );

    expect(mocks.captureServerError).toHaveBeenCalledTimes(1);
    expect(mocks.captureServerError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        category: "payment-drift",
        code: "ANALYTICS_COUNTER_DRIFT",
        fingerprint: "analytics-counters:apply",
      })
    );
  });

  it("still applies the delta when nothing fails", () => {
    const result = applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );

    expect(result).toEqual({ applied: true });
    expect(written("analytics/current")).toMatchObject({ revenue: "inc:120" });
    expect(mocks.captureServerError).not.toHaveBeenCalled();
  });
});

/*
 * A project where migration 009 has never run. `analytics/current` is absent, so
 * increments would create month and customer documents that read as a summary and
 * are not one — a dev project was found in exactly that state. Each test starts a
 * fresh module instance because the presence cache lives in module scope.
 */
describe("applyRequestCounterDelta — summary document missing", () => {
  const freshModule = async () => {
    vi.resetModules();
    return import("./requestCounters");
  };

  it("still writes the first delta, because absence is not known yet", async () => {
    mocks.summaryExists = false;
    const { applyRequestCounterDelta, requestCounterDelta } =
      await freshModule();

    const result = applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );

    // The probe runs off the critical path: a settlement cannot wait for a read.
    expect(result).toEqual({ applied: true });
    expect(written("analytics/current")).toMatchObject({ revenue: "inc:120" });
  });

  it("stops writing once the probe has seen the summary missing", async () => {
    mocks.summaryExists = false;
    const { applyRequestCounterDelta, requestCounterDelta } =
      await freshModule();

    applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );
    await vi.waitFor(() => expect(mocks.getSummary).toHaveBeenCalled());

    mocks.set.mockClear();

    const second = applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );

    // Nothing is written into a half-initialised summary; migration 009 rebuilds
    // the counters from `requests`, so a skipped increment is recoverable.
    expect(second).toMatchObject({ applied: false, skipped: true });
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("reports the missing backfill once, not once per payment", async () => {
    mocks.summaryExists = false;
    const { applyRequestCounterDelta, requestCounterDelta } =
      await freshModule();

    applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );
    await vi.waitFor(() => expect(mocks.getSummary).toHaveBeenCalled());

    applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );
    applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );

    const backfillReports = mocks.captureServerError.mock.calls.filter(
      ([, options]) =>
        (options as { code?: string }).code === "ANALYTICS_NOT_BACKFILLED"
    );

    expect(backfillReports).toHaveLength(1);
  });

  it("keeps writing when the summary exists", async () => {
    mocks.summaryExists = true;
    const { applyRequestCounterDelta, requestCounterDelta } =
      await freshModule();

    applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );
    await vi.waitFor(() => expect(mocks.getSummary).toHaveBeenCalled());

    mocks.set.mockClear();

    const second = applyRequestCounterDelta(
      writer,
      requestCounterDelta(awaitingPayment, paid)
    );

    expect(second).toEqual({ applied: true });
    expect(mocks.set).toHaveBeenCalled();
  });
});
