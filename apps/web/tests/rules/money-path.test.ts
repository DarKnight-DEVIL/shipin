// @vitest-environment node

/**
 * The money path end to end: capture → settlement → refund, against real
 * Firestore, with the analytics counters asserted at every step.
 *
 * The unit suites inject a transaction into `settleMainPayment` and
 * `settleRefund`, so they prove the writes those functions are handed, not that
 * running them leaves the ledger and the dashboard counters in a consistent
 * state. This drives the real functions against the emulator and reads the
 * counters back.
 *
 * One seam stays a fixture: the PayPal capture response. A successful capture
 * needs a payer to approve in a browser, which
 * `tests/contract/paypal.contract.test.ts` documents as out of reach for a
 * headless runner (`ORDER_NOT_APPROVED` is the best it can prove), and the
 * staging Playwright refund smoke covers the approved case. Everything after
 * the capture returns is real here: request state, payment fields, the counter
 * delta and its reverse on refund.
 *
 * Run with `npm run test:rules`, which starts the emulator and sets
 * `FIRESTORE_EMULATOR_HOST`.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { getApps } from "firebase-admin/app";

const EMULATOR_HOST = `http://127.0.0.1:${process.env.FIRESTORE_EMULATOR_PORT ?? 8080}`;

const USER_ID = "user-money-path";
const REQUEST_ID = "req-money-path";
const ORDER_ID = "ORDER-MONEY-PATH";
const CAPTURE_ID = "CAPTURE-MONEY-PATH";
const REFUND_TX_ID = "REFUND-MONEY-PATH";

/** The quote the payment is for, and therefore the amount the counters expect. */
const TOTAL = 104.7;

const mocks = vi.hoisted(() => ({
  sendNotification: vi.fn(),
  captureServerError: vi.fn(),
}));

vi.mock("@/features/notifications/services/notificationService", () => ({
  sendNotification: mocks.sendNotification,
}));

vi.mock("@/lib/errorTracking", () => ({
  captureServerError: mocks.captureServerError,
}));

import { adminDb } from "@/lib/firebaseAdmin";
import { settleMainPayment } from "@/lib/paypal/settleMainPayment";
import { settleRefund } from "@/lib/paypal/settleRefund";
import { REQUEST_STATUS } from "@/features/requests/services/requestStatus";

const requestRef = () => adminDb.collection("requests").doc(REQUEST_ID);
const orderRef = () => adminDb.collection("paypalPaymentOrders").doc(ORDER_ID);
const summaryRef = () => adminDb.collection("analytics").doc("current");

/** The date the request was created: the month bucket the counters use. */
const CREATED_AT = new Date("2026-03-15T10:00:00Z");
const MONTH_KEY = "2026-03";

async function clearFirestore() {
  /*
   * The project id comes from the initialised app, not a constant: emulator mode
   * starts the app with whatever `FIREBASE_ADMIN_PROJECT_ID` says or
   * `demo-shipin` when it says nothing, and clearing a different project returns
   * 200 while leaving this one untouched — which shows up as counters that
   * accumulate across tests and look like a double-write bug.
   */
  const projectId = getApps()[0]?.options.projectId ?? "demo-shipin";
  const response = await fetch(
    `${EMULATOR_HOST}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: "DELETE" }
  );
  if (!response.ok) {
    throw new Error(`could not clear the emulator: HTTP ${response.status}`);
  }
}

/**
 * Every field name containing a dot, at any depth — the trace a `set` with dotted
 * keys leaves behind, since Firestore stores those as literal field names.
 */
function dottedKeys(value: unknown, path = ""): string[] {
  if (value === null || typeof value !== "object") return [];

  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, entry]) => [
      ...(key.includes(".") ? [`${path}${key}`] : []),
      ...dottedKeys(entry, `${path}${key}.`),
    ]
  );
}

/**
 * A request awaiting payment, the payment order the browser created, and the
 * counter documents a backfilled project would already hold for it.
 *
 * The summary is seeded in the shape the backfill writes — every status key at
 * zero, nested `byStatus` and `financials` — because a settlement only touches
 * the keys that move. A partial summary would not match production, where
 * migration 009 always wrote the full document first.
 *
 * It is seeded at all on purpose: a settlement skips its counter writes when the
 * summary is known missing (the guard that stops a project without a backfill
 * from accruing deltas), so seeding it is what exercises the write path.
 */
async function seed() {
  await requestRef().set({
    userId: USER_ID,
    email: "customer@example.test",
    status: "awaiting_payment",
    createdAt: Timestamp.fromDate(CREATED_AT),
    quote: { breakdown: { grandTotal: TOTAL } },
  });

  await orderRef().set({
    userId: USER_ID,
    status: "capturing",
    baseAmount: 100,
    totalRequired: TOTAL,
    walletApplied: 0,
    // A price snapshot, the way create-order stores it.
    paypalAmount: TOTAL,
  });

  // The backfilled summary for a project holding this one unpaid request.
  await summaryRef().set({
    schemaVersion: 1,
    totalRequests: 1,
    byStatus: {
      ...Object.fromEntries(
        Object.values(REQUEST_STATUS).map((status) => [status, 0])
      ),
      awaiting_payment: 1,
    },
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
  });
}

/** What PayPal hands back for an approved capture of this order. */
async function settle() {
  const paymentOrder = (await orderRef().get()).data()!;

  return settleMainPayment({
    requestRef: requestRef() as never,
    paymentOrderRef: orderRef() as never,
    paymentOrder,
    requestId: REQUEST_ID,
    orderID: ORDER_ID,
    captureId: CAPTURE_ID,
    capturedAmount: TOTAL,
    capturedCurrency: "USD",
    expectedPayPalAmount: TOTAL,
  });
}

/** Every counter the settlement is supposed to move. */
async function counters() {
  const [summary, month, customer] = await Promise.all([
    summaryRef().get(),
    adminDb.collection("analyticsMonthly").doc(MONTH_KEY).get(),
    adminDb.collection("analyticsCustomers").doc(USER_ID).get(),
  ]);

  return {
    summary: summary.data() ?? {},
    month: month.data() ?? {},
    customer: customer.data() ?? {},
  };
}

beforeAll(async () => {
  await clearFirestore();
});

beforeEach(async () => {
  mocks.sendNotification.mockReset();
  mocks.captureServerError.mockReset();
  await clearFirestore();
  await seed();
});

describe("money path — capture, settle, refund", () => {
  it("settles the request and moves every counter the dashboard reads", async () => {
    const result = await settle();

    expect(result).toMatchObject({ ok: true, paymentMethod: "paypal" });

    const request = (await requestRef().get()).data()!;
    expect(request.status).toBe("paid");
    expect(request.payment).toMatchObject({
      status: "completed",
      provider: "paypal",
      paymentMethod: "paypal",
      orderId: ORDER_ID,
      captureId: CAPTURE_ID,
      currency: "USD",
      amount: TOTAL,
      paypalAmount: TOTAL,
      walletAmount: 0,
    });

    const { summary, month, customer } = await counters();

    // Revenue and the paid-order count move; the request itself was already
    // counted at creation, so settling it must not add a second request.
    expect(summary).toMatchObject({ totalRequests: 1, revenue: TOTAL });
    expect(summary.financials).toMatchObject({
      grossRevenue: TOTAL,
      paidOrders: 1,
    });

    // The month bucket must carry the same revenue as the summary, or the
    // chart and the total disagree.
    expect(month.revenue).toBe(TOTAL);

    // The customer bucket is what "revenue per customer" is built from.
    expect(customer).toMatchObject({ revenue: TOTAL, requestCount: 1 });
  });

  it("keeps the summary in the shape the nightly drift check compares against", async () => {
    /*
     * The regression this test exists for. `set({ "financials.grossRevenue": x },
     * { merge: true })` stores a field *named* `financials.grossRevenue`: only
     * `update()` reads a dot as a path. The backfill writes a nested `financials`
     * map, so a settlement left the document in a shape migration 009 reads as
     * drift — and the nightly job would have paged every night after the first
     * real payment, on counters that were arithmetically correct.
     *
     * The comparison itself lives in `scripts/`, which is outside this app's
     * typecheck program, so the shape is asserted here and the verifier's read
     * side is covered by `scripts/migrations/009-analytics-counters.test.ts`.
     */
    expect(await settle()).toMatchObject({ ok: true });

    const summary = (await summaryRef().get()).data()!;

    expect(dottedKeys(summary)).toEqual([]);
    expect(summary.financials).toMatchObject({
      grossRevenue: TOTAL,
      paidOrders: 1,
    });
    // The one seeded request moved buckets rather than being counted twice.
    expect(summary.byStatus).toMatchObject({ awaiting_payment: 0, paid: 1 });
  });

  it("does not move money or counters a second time when the capture is replayed", async () => {
    expect(await settle()).toMatchObject({ ok: true });

    const before = await counters();
    const beforeRequest = (await requestRef().get()).data()!;

    // The same capture delivered twice: PayPal retries, the sweep races the
    // webhook, a browser double-clicks. The second call must be a no-op.
    expect(await settle()).toMatchObject({ ok: true });

    expect(await counters()).toEqual(before);
    expect((await requestRef().get()).data()).toEqual(beforeRequest);
  });

  it("reverses the counters when the refund settles", async () => {
    expect(await settle()).toMatchObject({ ok: true });

    /*
     * The refund request itself is raised by another route, which is what would
     * normally write the `refundRequested` counter. This test drives settlement,
     * so it seeds the request in the state the refund route leaves behind.
     */
    await requestRef().update({
      refundRequest: {
        status: "requested",
        amount: TOTAL,
        walletAmount: 0,
        paypalAmount: TOTAL,
        reason: "Damaged on arrival",
      },
    });

    const result = await settleRefund({
      requestRef: requestRef() as never,
      paypal: { transactionId: REFUND_TX_ID, amount: TOTAL },
      walletTransactionRef: adminDb
        .collection("walletTransactions")
        .doc(`refund_${REFUND_TX_ID}`) as never,
      actor: { uid: "admin-1", email: "admin@shipin.test" },
    });

    expect(result).toMatchObject({ ok: true, paypalRecorded: TOTAL });

    const request = (await requestRef().get()).data()!;
    expect(request.status).toBe("refunded");
    expect(request.refundRequest).toMatchObject({ status: "completed" });

    const { summary, month, customer } = await counters();

    // The money the dashboard counts goes back to zero, in all three places.
    expect(summary).toMatchObject({ totalRequests: 1, revenue: 0 });
    expect(summary.financials).toMatchObject({
      grossRevenue: 0,
      paidOrders: 0,
    });
    expect(month.revenue).toBe(0);
    expect(customer.revenue).toBe(0);

    /*
     * `refundRequested` stays put. It counts requests raised, not refunds paid:
     * the +1 belongs to the route that raises the request, and `settleRefund`
     * does not move a counter it did not cause — which is what keeps a replayed
     * refund from double-counting.
     */
    expect(summary.refundRequested ?? 0).toBe(0);
  });

  it("records no counter movement when the captured amount is wrong", async () => {
    // A capture that does not match the stored order must refuse *before* any
    // write, so a tampered or stale order cannot inflate the dashboard.
    const result = await settleMainPayment({
      requestRef: requestRef() as never,
      paymentOrderRef: orderRef() as never,
      paymentOrder: (await orderRef().get()).data()!,
      requestId: REQUEST_ID,
      orderID: ORDER_ID,
      captureId: CAPTURE_ID,
      capturedAmount: 1,
      capturedCurrency: "USD",
      expectedPayPalAmount: TOTAL,
    });

    expect(result).toMatchObject({ ok: false, status: 400 });
    expect((await requestRef().get()).data()!.status).toBe("awaiting_payment");

    const { summary } = await counters();
    expect(summary).toMatchObject({ totalRequests: 1 });
    expect(summary.revenue ?? 0).toBe(0);
    expect(summary.financials?.paidOrders ?? 0).toBe(0);
  });
});
