// @vitest-environment node

/**
 * The wallet rail end to end: reserve → settle → refund, against real Firestore,
 * judged by the real ledger sweep.
 *
 * `settleMainPayment` and `settleRefund` are covered by unit suites that inject a
 * transaction, so what is proven there is the writes they are handed. This drives
 * them for real and then asks the production checker — `POST
 * /api/admin/wallet/invariants`, the daily cron — whether the wallet balance
 * still equals the sum of its ledger and its reservation still equals the sum of
 * its active holds. A settlement that debits twice, or consumes a hold without
 * releasing the reservation, passes a mocked-transaction test and fails here.
 *
 * The hold and the wallet are seeded with the same helpers the create-order route
 * writes them with (`balanceFields`, `reservedFields`, `holdAmountFields`,
 * `ledgerFields`), so the fixture cannot drift from the production shape — in
 * particular it carries both money shapes, which is the bug that once zeroed
 * every wallet share.
 *
 * Run with `npm run test:rules`, which starts the emulator and sets
 * `FIRESTORE_EMULATOR_HOST`.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { getApps } from "firebase-admin/app";

import { adminDb } from "@/lib/firebaseAdmin";
import { settleMainPayment } from "@/lib/paypal/settleMainPayment";
import { settleRefund } from "@/lib/paypal/settleRefund";
import {
  WALLET_HOLDS_COLLECTION,
  WALLET_HOLD_TTL_MS,
  walletHoldDocId,
} from "@/lib/paypal/walletHolds";
import {
  balanceFields,
  holdAmountFields,
  ledgerFields,
  reservedFields,
} from "@/lib/moneyMode";
import { signCronRequest } from "@/lib/cronAuth";
import { POST as runWalletSweep } from "@/app/api/admin/wallet/invariants/route";

const EMULATOR_HOST = `http://127.0.0.1:${process.env.FIRESTORE_EMULATOR_PORT ?? 8080}`;

const USER_ID = "user-wallet-path";
const REQUEST_ID = "req-wallet-path";
const ORDER_ID = "ORDER-WALLET-1";
const CAPTURE_ID = "CAPTURE-WALLET-1";

/** $104.70 = $50.00 from the wallet + $54.70 from PayPal. */
const TOTAL = 104.7;
const WALLET_SHARE = 50;
const PAYPAL_SHARE = 54.7;
const WALLET_SHARE_MINOR = 5000;

/*
 * A fixture secret: the sweep refuses to run without one, and signing a request
 * for it is how the cron proves it is the caller. Prefixed so the committed-value
 * scanner sees a test value rather than a credential.
 */
const CRON_SECRET = "test-cron-secret";

const CREATED_AT = new Date("2026-03-15T10:00:00.000Z");

const walletRef = () => adminDb.collection("wallets").doc(USER_ID);
const requestRef = (id = REQUEST_ID) => adminDb.collection("requests").doc(id);
const holdRef = () =>
  adminDb.collection(WALLET_HOLDS_COLLECTION).doc(walletHoldDocId("test-hold"));
const orderRef = () => adminDb.collection("paypalPaymentOrders").doc(ORDER_ID);
const summaryRef = () => adminDb.doc("analytics/current");

/** Every field name containing a dot — the trace a merge-set of dotted keys leaves. */
function dottedKeys(value: unknown, path = ""): string[] {
  if (value === null || typeof value !== "object") return [];

  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, entry]) => [
      ...(key.includes(".") ? [`${path}${key}`] : []),
      ...dottedKeys(entry, `${path}${key}.`),
    ]
  );
}

async function clearFirestore() {
  // The project id comes from the initialised app: emulator mode starts it with
  // `demo-shipin` unless FIREBASE_ADMIN_PROJECT_ID says otherwise, and clearing a
  // different project returns 200 while leaving this one untouched.
  const projectId = getApps()[0]?.options.projectId ?? "demo-shipin";
  const response = await fetch(
    `${EMULATOR_HOST}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: "DELETE" }
  );
  if (!response.ok) {
    throw new Error(`could not clear the emulator: HTTP ${response.status}`);
  }
}

beforeAll(clearFirestore);
beforeEach(async () => {
  await clearFirestore();
  await seed();
});

/**
 * A funded wallet, the reservation the checkout made, the payment order it
 * belongs to, and the request being paid for.
 *
 * `withBalanceMinor` drains the wallet without touching the reservation, which is
 * the state a payment made against reserved money can still find itself in.
 */
async function seed(withBalanceMinor = WALLET_SHARE_MINOR) {
  const now = Timestamp.fromDate(CREATED_AT);

  /*
   * Opening balance as a ledger row, not just a number: the sweep treats a
   * balance with no ledger behind it as unbacked money, so a fixture without one
   * would report drift before any code under test ran.
   */
  await adminDb
    .collection("walletTransactions")
    .doc("topup-opening")
    .set({
      userId: USER_ID,
      type: "topup",
      ...ledgerFields(withBalanceMinor, withBalanceMinor),
      description: "Opening balance",
      createdAt: now,
    });

  await walletRef().set({
    userId: USER_ID,
    currency: "USD",
    ...balanceFields(withBalanceMinor),
    ...reservedFields(WALLET_SHARE_MINOR),
    createdAt: now,
    updatedAt: now,
  });

  await holdRef().set({
    userId: USER_ID,
    ...holdAmountFields(WALLET_SHARE_MINOR),
    status: "reserved",
    idempotencyKey: "test-hold",
    orderId: null,
    /*
     * Relative to now, not to `CREATED_AT`: the sweep reports a reservation whose
     * hold has expired, which is correct — an expired hold is money the customer
     * cannot spend and nothing will release until the next checkout. (It caught
     * exactly that when this fixture anchored the TTL to the seeded date.)
     */
    expiresAt: new Date(Date.now() + WALLET_HOLD_TTL_MS),
    createdAt: now,
  });

  await orderRef().set({
    userId: USER_ID,
    status: "capturing",
    baseAmount: TOTAL,
    totalRequired: TOTAL,
    walletApplied: WALLET_SHARE,
    walletHoldId: walletHoldDocId("test-hold"),
    // A price snapshot, the way create-order stores it.
    paypalAmount: PAYPAL_SHARE,
  });

  await requestRef().set({
    userId: USER_ID,
    email: "customer@example.test",
    status: "awaiting_payment",
    createdAt: now,
    quote: { breakdown: { grandTotal: TOTAL } },
  });

  /*
   * The summary in the shape the backfill writes, so the settlement's counter
   * delta is exercised rather than skipped and stays comparable with the nightly
   * drift check (see money-path.test.ts).
   */
  await summaryRef().set({
    schemaVersion: 1,
    totalRequests: 1,
    byStatus: { awaiting_payment: 1 },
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

/** What PayPal hands back for an approved capture of the PayPal share. */
async function settle(captureId = CAPTURE_ID) {
  const orderSnapshot = await orderRef().get();

  return settleMainPayment({
    requestRef: requestRef(),
    paymentOrderRef: orderRef(),
    paymentOrder: orderSnapshot.data()!,
    requestId: REQUEST_ID,
    orderID: ORDER_ID,
    captureId,
    capturedAmount: PAYPAL_SHARE,
    capturedCurrency: "USD",
    expectedPayPalAmount: PAYPAL_SHARE,
  });
}

async function wallet() {
  return (await walletRef().get()).data()!;
}

/**
 * The production ledger sweep, driven through its real handler and a real signed
 * cron request — the same check that runs nightly and pages on drift.
 */
async function sweep() {
  process.env.CRON_SECRET = CRON_SECRET;

  const path = "/api/admin/wallet/invariants";
  const timestamp = String(Date.now());
  const response = await runWalletSweep(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        "x-cron-timestamp": timestamp,
        "x-cron-signature": signCronRequest(
          "POST",
          path,
          timestamp,
          "",
          CRON_SECRET
        ),
      },
    }) as never
  );

  return {
    status: response.status,
    body: (await response.json()) as {
      success: boolean;
      checked: { wallets: number; walletTransactions: number };
      drift: unknown[];
    },
  };
}

describe("wallet path — reserve, settle, refund", () => {
  it("debits the wallet share, consumes the hold, and writes one ledger row", async () => {
    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });

    const result = await settle();

    expect(result).toMatchObject({ ok: true });
    if (!result.ok) throw new Error("settlement refused");

    const after = await wallet();
    expect(after.balanceMinor).toBe(0);
    expect(after.balance).toBe(0);
    // The reservation goes with the money: a consumed hold that stayed counted
    // would lock that part of the balance forever.
    expect(after.reservedMinor).toBe(0);

    expect((await holdRef().get()).exists).toBe(false);

    const ledger = (
      await adminDb
        .collection("walletTransactions")
        .doc(`paypal_${CAPTURE_ID}`)
        .get()
    ).data();
    expect(ledger).toMatchObject({
      userId: USER_ID,
      type: "payment",
      amountMinor: -WALLET_SHARE_MINOR,
      balanceAfterMinor: 0,
    });

    const request = (await requestRef().get()).data()!;
    expect(request.status).toBe("paid");
    expect(request.payment).toMatchObject({
      paymentMethod: "wallet_and_paypal",
      walletAmount: WALLET_SHARE,
      paypalAmount: PAYPAL_SHARE,
      amount: TOTAL,
    });

    // The sweep is the assertion that the debits, the reservation and the ledger
    // agree; the numbers above are the detail.
    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });
  });

  it("does not debit the wallet twice when the capture is replayed", async () => {
    expect(await settle()).toMatchObject({ ok: true });
    expect(await settle()).toMatchObject({ ok: true });

    const after = await wallet();
    expect(after.balanceMinor).toBe(0);
    expect(after.reservedMinor).toBe(0);

    const rows = await adminDb
      .collection("walletTransactions")
      .where("userId", "==", USER_ID)
      .get();
    // The opening balance and one payment debit.
    expect(rows.size).toBe(2);

    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });
  });

  it("returns the wallet share and closes the refund", async () => {
    expect(await settle()).toMatchObject({ ok: true });

    // What the refund-request route records: both portions outstanding.
    await requestRef().update({
      refundRequest: {
        status: "requested",
        walletAmount: WALLET_SHARE,
        paypalAmount: PAYPAL_SHARE,
        walletStatus: "pending",
        paypalRefundStatus: "pending",
      },
    });

    const result = await settleRefund({
      requestRef: requestRef(),
      paypal: { transactionId: "REFUND-WALLET-1", amount: PAYPAL_SHARE },
      walletTransactionRef: adminDb
        .collection("walletTransactions")
        .doc("refund_req-wallet-path"),
      actor: { uid: "admin-1", email: "admin@example.test" },
    });

    expect(result).toMatchObject({ ok: true, walletCredited: WALLET_SHARE });
    if (!result.ok) throw new Error("refund refused");

    const after = await wallet();
    expect(after.balanceMinor).toBe(WALLET_SHARE_MINOR);
    expect(after.balance).toBe(WALLET_SHARE);
    expect(after.reservedMinor).toBe(0);

    const request = (await requestRef().get()).data()!;
    expect(request.status).toBe("refunded");
    expect(request.refundRequest.status).toBe("completed");

    // A refund is money back in the wallet, so the ledger has to net to the
    // balance again — the sweep is what proves the credit carried an amount.
    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });

    /*
     * And a replay credits nothing: the request is closed, so the wallet portion
     * counts as done. This is the shape of the worst money bug in a refund rail —
     * the customer keeps the goods and gets paid twice — and the sweep below
     * would report it as a balance the ledger does not back, but only after the
     * fact.
     */
    const replay = await settleRefund({
      requestRef: requestRef(),
      paypal: { transactionId: "REFUND-WALLET-1", amount: PAYPAL_SHARE },
      walletTransactionRef: adminDb
        .collection("walletTransactions")
        .doc("refund_req-wallet-path-replay"),
      actor: { uid: "admin-1", email: "admin@example.test" },
    });

    expect(replay).toMatchObject({ ok: false });
    expect((await wallet()).balanceMinor).toBe(WALLET_SHARE_MINOR);
    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });
  });

  it("refuses the wallet share when the balance is gone, writing nothing", async () => {
    /*
     * The reservation exists but the balance behind it does not — a second writer
     * spending "balance" instead of "available", or an admin adjustment. The
     * settlement must refuse rather than debit into a negative wallet, and it must
     * leave the request unpaid so the cron or PayPal retry can settle it later.
     */
    await clearFirestore();
    await seed(0);

    await expect(settle()).rejects.toThrow(/Insufficient wallet balance/);

    expect((await requestRef().get()).data()!.status).toBe("awaiting_payment");
    expect((await wallet()).balanceMinor).toBe(0);
    expect(
      await adminDb
        .collection("walletTransactions")
        .doc(`paypal_${CAPTURE_ID}`)
        .get()
    ).toMatchObject({ exists: false });

    // Nothing was written, so the reserved amount is still exactly the hold.
    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });
  });
});

/**
 * A guard on the assertions above: they compare both money shapes, so a future
 * strip of the decimal fields is a change this suite notices rather than a silent
 * mismatch between the fixture and production.
 */
describe("wallet path — fixture", () => {
  it("keeps the counter summary free of dotted field names", async () => {
    expect(await settle()).toMatchObject({ ok: true });
    expect(dottedKeys((await summaryRef().get()).data()!)).toEqual([]);
  });
});
