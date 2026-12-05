// @vitest-environment node

/**
 * The overlap between the two refund rails: a request can be refunded in parts,
 * in full, or both — and only one of those has ever been true at a time.
 *
 * `remainingRefundable` nets prior partials out of every *amount* decision, which
 * is why "partial, then full" returns exactly what is left. What it cannot do is
 * stop the two rails from running over each other: a partial offer accepted
 * before a full refund was raised completes afterwards, and the full refund pays
 * the remainder it computed before that partial existed. Nothing in either
 * settlement re-reads the other rail.
 *
 * These drive the real admin refund route, the real partial completion and the
 * real settlement against the emulator, and check the total returned against
 * what the customer paid.
 *
 * Run with `npm run test:rules`.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { getApps } from "firebase-admin/app";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));

import { adminDb } from "@/lib/firebaseAdmin";
import { settleRefund } from "@/lib/paypal/settleRefund";
import { balanceFields, ledgerFields, reservedFields } from "@/lib/moneyMode";
import { signCronRequest } from "@/lib/cronAuth";
import { POST as initiateRefund } from "@/app/api/admin/requests/[requestId]/refund/route";
import { POST as completePartialRefund } from "@/app/api/admin/requests/[requestId]/partial-refund/complete/route";
import { POST as runWalletSweep } from "@/app/api/admin/wallet/invariants/route";

const EMULATOR_HOST = `http://127.0.0.1:${process.env.FIRESTORE_EMULATOR_PORT ?? 8080}`;

const USER_ID = "user-refund-overlap";
const REQUEST_ID = "req-refund-overlap";

/** $104.70 paid: $50.00 from the wallet, $54.70 through PayPal. */
const WALLET_SHARE = 50;
const PAYPAL_SHARE = 54.7;
const TOTAL = 104.7;
const WALLET_SHARE_MINOR = 5000;

/** A partial refund of $30.00, taken from the wallet share. */
const PARTIAL_AMOUNT = 30;

const CRON_SECRET = "test-cron-secret";

const CREATED_AT = new Date("2026-03-15T10:00:00.000Z");

const walletRef = () => adminDb.collection("wallets").doc(USER_ID);
const requestRef = () => adminDb.collection("requests").doc(REQUEST_ID);

async function clearFirestore() {
  const projectId = getApps()[0]?.options.projectId ?? "demo-shipin";
  const response = await fetch(
    `${EMULATOR_HOST}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: "DELETE" }
  );
  if (!response.ok) {
    throw new Error(`could not clear the emulator: HTTP ${response.status}`);
  }
}

beforeAll(async () => {
  mocks.requireAdmin.mockResolvedValue({
    uid: "admin-1",
    email: "admin@example.test",
  });
  mocks.getAdminAuthError.mockReturnValue({ status: 500, error: "Internal" });
  await clearFirestore();
});

beforeEach(async () => {
  await clearFirestore();
  await seed();
});

/**
 * A purchased request paid from both rails, with the wallet drained and the two
 * ledger rows that explain it.
 *
 * "Purchased" is what the admin refund route requires — partial refunds leave the
 * request in that state, which is exactly why they slip past a status check.
 */
async function seed() {
  const now = Timestamp.fromDate(CREATED_AT);

  await adminDb
    .collection("users")
    .doc(USER_ID)
    .set({ email: "customer@example.test", role: "customer" });

  await adminDb
    .collection("walletTransactions")
    .doc("topup-opening")
    .set({
      userId: USER_ID,
      type: "topup",
      ...ledgerFields(WALLET_SHARE_MINOR, WALLET_SHARE_MINOR),
      description: "Opening balance",
      createdAt: now,
    });

  await adminDb
    .collection("walletTransactions")
    .doc("payment-spent")
    .set({
      userId: USER_ID,
      type: "payment",
      ...ledgerFields(-WALLET_SHARE_MINOR, 0),
      description: "Request Payment",
      createdAt: now,
    });

  await walletRef().set({
    userId: USER_ID,
    currency: "USD",
    ...balanceFields(0),
    ...reservedFields(0),
    createdAt: now,
    updatedAt: now,
  });

  await requestRef().set({
    userId: USER_ID,
    email: "customer@example.test",
    status: "purchased",
    createdAt: now,
    quote: { breakdown: { grandTotal: TOTAL } },
    payment: {
      provider: "wallet_and_paypal",
      paymentMethod: "wallet_and_paypal",
      orderId: "ORDER-1",
      captureId: "CAPTURE-1",
      amount: TOTAL,
      amountPaid: TOTAL,
      paypalAmount: PAYPAL_SHARE,
      walletAmount: WALLET_SHARE,
      quoteAmount: TOTAL,
      currency: "USD",
      status: "completed",
      paidAt: now,
    },
  });
}

/** The offer the customer accepted, before the admin has paid it. */
async function acceptPartialOffer(amount: number) {
  await requestRef().update({
    partialRefundOffer: {
      id: "offer-1",
      status: "accepted",
      amount,
      reason: "Damaged item",
      selectedMethod: "original_payment",
      createdAt: Timestamp.fromDate(CREATED_AT),
    },
  });
}

/** A partial refund already paid, as the completion route records it. */
async function recordPartialRefund(amount: number, walletAmount: number) {
  const request = (await requestRef().get()).data()!;

  await requestRef().update({
    partialRefunds: [
      ...((request.partialRefunds as unknown[]) ?? []),
      {
        id: "partial-1",
        amount,
        method: "original_payment",
        walletRefundAmount: walletAmount,
        paypalRefundAmount: 0,
        createdAt: Timestamp.fromDate(CREATED_AT),
        createdBy: "admin-1",
      },
    ],
  });
}

function partialCompletion() {
  return completePartialRefund(
    new NextRequest(
      `http://localhost/api/admin/requests/${REQUEST_ID}/partial-refund/complete`,
      {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: JSON.stringify({}),
      }
    ),
    { params: Promise.resolve({ requestId: REQUEST_ID }) }
  );
}

function fullRefundInitiation() {
  return initiateRefund(
    new NextRequest(
      `http://localhost/api/admin/requests/${REQUEST_ID}/refund`,
      {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: JSON.stringify({}),
      }
    ),
    { params: Promise.resolve({ requestId: REQUEST_ID }) }
  );
}

async function settlePaypalShare(transactionId = "REFUND-OVERLAP-1") {
  return settleRefund({
    requestRef: requestRef(),
    paypal: { transactionId, amount: PAYPAL_SHARE },
    walletTransactionRef: adminDb
      .collection("walletTransactions")
      .doc(`refund_${transactionId}`),
    actor: { uid: "admin-1", email: "admin@example.test" },
  });
}

/** Total the customer has been given back, counting a refund paid through PayPal. */
async function returnedToCustomer() {
  const wallet = (await walletRef().get()).data()!;
  const request = (await requestRef().get()).data()!;
  const paypalRefunded =
    request.refundRequest?.paypalRefundStatus === "completed"
      ? Number(request.refundRequest.paypalRefundAmount ?? 0)
      : 0;

  return {
    wallet: Number(wallet.balance ?? 0),
    total: Number(wallet.balance ?? 0) + paypalRefunded,
  };
}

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
    body: (await response.json()) as { drift: unknown[] },
  };
}

describe("refund overlap — partial and full on the same request", () => {
  it("returns only what is left when a full refund follows a partial", async () => {
    // The ordering the code was written for: the amount is computed after the
    // partial, so `remainingRefundable` keeps the total honest.
    await acceptPartialOffer(PARTIAL_AMOUNT);

    const partial = await partialCompletion();
    expect(partial.status).toBe(200);

    const initiation = await fullRefundInitiation();
    expect(initiation.status).toBe(200);

    const early = (await requestRef().get()).data()!.refundRequest;
    expect(early.walletAmount).toBe(WALLET_SHARE - PARTIAL_AMOUNT);
    expect(early.paypalAmount).toBe(PAYPAL_SHARE);

    expect(await settlePaypalShare()).toMatchObject({ ok: true });

    // Wallet share back in full (30 by the partial, 20 by the full refund) and
    // the PayPal share through PayPal: 104.70 of 104.70, never more.
    expect(await returnedToCustomer()).toMatchObject({
      wallet: WALLET_SHARE,
      total: TOTAL,
    });
    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });
  });

  it("refuses a partial refund once a full refund is pending", async () => {
    /*
     * The offer was accepted first, the full refund was raised second. The full
     * refund claims everything remaining — including the wallet share this offer
     * would pay — so completing the offer as well returns the same money twice.
     * The partial completion reads neither the request status nor refundRequest.
     */
    await acceptPartialOffer(PARTIAL_AMOUNT);
    expect((await fullRefundInitiation()).status).toBe(200);

    const partial = await partialCompletion();

    expect(partial.status).toBe(409);
    expect((await partial.json()).code).toBe("FULL_REFUND_PENDING");
    expect((await returnedToCustomer()).wallet).toBe(0);
  });

  it("refuses a partial refund on a request that is already refunded", async () => {
    await acceptPartialOffer(PARTIAL_AMOUNT);
    expect((await fullRefundInitiation()).status).toBe(200);
    expect(await settlePaypalShare()).toMatchObject({ ok: true });

    const before = await returnedToCustomer();
    const partial = await partialCompletion();

    expect(partial.status).toBe(409);
    expect((await partial.json()).code).toBe("REQUEST_ALREADY_REFUNDED");
    // Nothing moved: the full refund already returned what was paid.
    expect(await returnedToCustomer()).toMatchObject(before);
    expect(before.total).toBe(TOTAL);
  });

  it("has the sweep catch a refunded request that under-returns", async () => {
    /*
     * The state a bug would leave, written straight to Firestore: the request is
     * closed as refunded, the wallet and its ledger agree with each other, and the
     * customer is short. Nothing else in the sweep can see it — every other
     * comparison is two numbers describing the same movement.
     */
    expect((await fullRefundInitiation()).status).toBe(200);
    // 74.70 of the 104.70 paid: the wallet share was never returned.
    await requestRef().update({
      status: "refunded",
      refundRequest: {
        status: "completed",
        amount: 74.7,
        walletAmount: 50,
        paypalAmount: 54.7,
      },
    });

    const report = await sweep();

    expect(report.status).toBe(409);
    expect(report.body.drift).toEqual([
      expect.objectContaining({
        kind: "refund_total_mismatch",
        requestId: REQUEST_ID,
      }),
    ]);
  });

  it("refuses a full refund when a partial landed after it was raised", async () => {
    /*
     * The other direction, and the one a status check cannot catch: the full
     * refund fixed its amounts, then a partial was paid out of the same sources.
     * Settling pays the amounts that were fixed before the partial existed.
     */
    expect((await fullRefundInitiation()).status).toBe(200);
    await recordPartialRefund(PARTIAL_AMOUNT, PARTIAL_AMOUNT);

    // The partial's money is in the wallet, so make the balance match the ledger
    // the way the completion route would have left it.
    await walletRef().update({
      ...balanceFields(PARTIAL_AMOUNT * 100),
    });
    await adminDb
      .collection("walletTransactions")
      .doc("partial-paid")
      .set({
        userId: USER_ID,
        type: "refund",
        ...ledgerFields(PARTIAL_AMOUNT * 100, PARTIAL_AMOUNT * 100),
        requestId: REQUEST_ID,
        createdAt: Timestamp.fromDate(CREATED_AT),
      });

    const result = await settlePaypalShare("REFUND-OVERLAP-2");

    expect(result).toMatchObject({ ok: false });
    if (result.ok) throw new Error("settled a refund that no longer matched");
    expect(result.code).toBe("REFUND_AMOUNT_CHANGED");

    // The wallet still holds only the partial, so nothing was refunded twice.
    expect((await returnedToCustomer()).wallet).toBe(PARTIAL_AMOUNT);
    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });
  });
});
