// @vitest-environment node

/**
 * The refund both rails meet on: an admin credit while a refund is pending, then
 * the refund settling.
 *
 * Before this, the two paths paid the same money twice. The credit route warned
 * that a pending refund existed and recorded the acknowledgement, but nothing
 * linked the credit to the refund, so `settleRefund` credited the wallet share
 * again. Both ledger rows are legitimate writes, the balance still equals the
 * ledger and no PayPal charge is involved, so neither the ledger sweep nor the
 * reconciler could see it — the documented blind spot.
 *
 * The credit route now records the wallet share as returned on the request, in
 * the same transaction as the money, when the credit covers it. This drives the
 * real route and the real settlement against the emulator and checks the total
 * returned against what was paid, then asks the production ledger sweep whether
 * the books agree.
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
import { POST as adminCredit } from "@/app/api/admin/wallet/credit/route";
import { POST as completePartialRefund } from "@/app/api/admin/requests/[requestId]/partial-refund/complete/route";
import { POST as runWalletSweep } from "@/app/api/admin/wallet/invariants/route";

const EMULATOR_HOST = `http://127.0.0.1:${process.env.FIRESTORE_EMULATOR_PORT ?? 8080}`;

const USER_ID = "user-refund-both";
const REQUEST_ID = "req-refund-both";

/** $104.70 paid: $50.00 from the wallet, $54.70 through PayPal. */
const TOTAL = 104.7;
const WALLET_SHARE = 50;
const PAYPAL_SHARE = 54.7;
const WALLET_SHARE_MINOR = 5000;

/** A partial refund of $30.00, all of it from the wallet share left over. */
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
  await seed("full-refund");
});

/**
 * A request that was paid from both rails and now has a refund open for both
 * portions — the state the refund-request route leaves behind.
 *
 * The wallet is drained to zero by the payment, with the two ledger rows that
 * explain it, so the sweep has a book to balance rather than an unexplained
 * number.
 */
async function seed(mode: "full-refund" | "partial-offer") {
  const now = Timestamp.fromDate(CREATED_AT);

  // The credit route refuses an unknown customer and an admin one.
  await adminDb.collection("users").doc(USER_ID).set({
    email: "customer@example.test",
    role: "customer",
    createdAt: now,
  });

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
    status: "paid",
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
    ...(mode === "full-refund"
      ? {
          refundRequest: {
            status: "requested",
            amount: TOTAL,
            walletAmount: WALLET_SHARE,
            paypalAmount: PAYPAL_SHARE,
            walletStatus: "pending",
            paypalRefundStatus: "pending",
          },
        }
      : {
          // An offer the customer accepted and the admin has not paid yet: the
          // money moves on `/partial-refund/complete`, not here.
          partialRefundOffer: {
            id: "offer-1",
            status: "accepted",
            amount: PARTIAL_AMOUNT,
            reason: "Damaged item",
            selectedMethod: "original_payment",
            createdAt: now,
          },
        }),
  });
}

function credit(amount: number, force = true) {
  return adminCredit(
    new NextRequest("http://localhost/api/admin/wallet/credit", {
      method: "POST",
      headers: { authorization: "Bearer admin-token" },
      body: JSON.stringify({
        customerId: USER_ID,
        amount,
        description: "Refund wallet share",
        force,
      }),
    })
  );
}

async function wallet() {
  return (await walletRef().get()).data()!;
}

async function auditRows() {
  return (
    await adminDb
      .collection("adminAuditLog")
      .where("action", "==", "wallet.credit")
      .get()
  ).docs.map((doc) => doc.data());
}

/** The production ledger sweep, through its real handler and a signed request. */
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
    body: (await response.json()) as { success: boolean; drift: unknown[] },
  };
}

describe("refund both portions — admin credit then settlement", () => {
  it("returns the customer exactly what they paid, once", async () => {
    /*
     * The admin pays the wallet half by hand, acknowledging the pending refund.
     * That credit covers the refund's wallet share, so the request is marked as
     * returned by it.
     */
    const creditResponse = await credit(WALLET_SHARE);
    expect(creditResponse.status).toBe(200);

    const afterCredit = await requestRef().get();
    expect(afterCredit.get("refundRequest.walletStatus")).toBe("completed");
    expect(afterCredit.get("refundRequest.walletCreditSource")).toBe(
      "admin_credit"
    );
    expect((await wallet()).balanceMinor).toBe(WALLET_SHARE_MINOR);

    // The audit row names the refund the credit settled, which is the trace an
    // operator greps for when a balance looks doubled.
    const [audit] = await auditRows();
    expect(audit.detail).toMatchObject({
      pendingRefundAcknowledged: true,
      refundWalletPortionCredited: true,
      linkedRefundId: REQUEST_ID,
    });

    /*
     * The refund settles the PayPal portion. The wallet share was already
     * returned by the credit above, so this must not pay it a second time —
     * which is exactly what used to happen.
     */
    const refund = await settleRefund({
      requestRef: requestRef(),
      paypal: { transactionId: "REFUND-BOTH-1", amount: PAYPAL_SHARE },
      walletTransactionRef: adminDb
        .collection("walletTransactions")
        .doc("refund_both_1"),
      actor: { uid: "admin-1", email: "admin@example.test" },
    });

    expect(refund).toMatchObject({ ok: true, walletCredited: 0 });
    if (!refund.ok) throw new Error("refund refused");

    const settled = await requestRef().get();
    expect(settled.data()!.status).toBe("refunded");
    expect(settled.get("refundRequest.status")).toBe("completed");

    /*
     * Paid 104.70, got back 104.70: 50.00 to the wallet by the credit above and
     * 54.70 through PayPal, which settles outside the wallet. Before the link
     * existed the wallet held 100.00 and every check still passed.
     */
    expect((await wallet()).balanceMinor).toBe(WALLET_SHARE_MINOR);

    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });
  });

  it("still pays the wallet share itself when the credit is only goodwill", async () => {
    /*
     * A small credit is not the wallet half of anything, so it stays unlinked and
     * the refund pays the share it fixed. The customer ends with the goodwill
     * amount on top — that is the admin's gift, not a double refund.
     */
    expect((await credit(10)).status).toBe(200);
    expect((await requestRef().get()).get("refundRequest.walletStatus")).toBe(
      "pending"
    );

    const refund = await settleRefund({
      requestRef: requestRef(),
      paypal: { transactionId: "REFUND-BOTH-2", amount: PAYPAL_SHARE },
      walletTransactionRef: adminDb
        .collection("walletTransactions")
        .doc("refund_both_2"),
      actor: { uid: "admin-1", email: "admin@example.test" },
    });

    expect(refund).toMatchObject({ ok: true, walletCredited: WALLET_SHARE });
    // The 10.00 goodwill, the wallet share the refund owed, and nothing from the
    // PayPal portion — that one goes back through PayPal.
    expect((await wallet()).balanceMinor).toBe(1000 + WALLET_SHARE_MINOR);

    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });
  });

  it("names the amount a partial refund would pay twice, and matches it", async () => {
    /*
     * The partial refund is the same hazard through a different field: the offer
     * lives on `partialRefundOffer`, so the credit route's original advisory — a
     * query on `refundRequest.status` — could not see it. The admin got no
     * warning at all and `/partial-refund/complete` then paid the wallet portion
     * on top of the credit.
     *
     * A partial refund has no fixed wallet share to link the way a full refund
     * does: its split depends on what earlier partials already returned. So the
     * credit stays a gift and the completion still pays its own share — the
     * control is that the admin is told, with a number, and the audit row keeps
     * it. This asserts the number in the warning is the number that is then paid.
     */
    await clearFirestore();
    await seed("partial-offer");

    // No force: refused, and nothing written.
    expect((await credit(20, false)).status).toBe(409);
    expect((await wallet()).balanceMinor).toBe(0);

    const creditResponse = await credit(20);
    expect(creditResponse.status).toBe(200);
    const warning = (await creditResponse.json()).warning as string;
    expect(warning).toContain("partial refund awaiting payment");
    expect(warning).toContain("30.00");

    const [audit] = await auditRows();
    expect(audit.detail).toMatchObject({
      pendingPartialRefundAcknowledged: true,
      partialRefundIds: [REQUEST_ID],
      duplicateWalletAmount: PARTIAL_AMOUNT,
    });

    // The completion the warning describes, through its real route.
    const response = await completePartialRefund(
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

    expect(response.status).toBe(200);
    expect((await response.json()).refund.walletRefund).toBe(PARTIAL_AMOUNT);

    // The audit row named 30.00, and 30.00 is what the refund paid into the
    // wallet. 20.00 is the acknowledged gift on top.
    expect((await wallet()).balanceMinor).toBe(
      2000 + Math.round(PARTIAL_AMOUNT * 100)
    );

    expect(await sweep()).toMatchObject({ status: 200, body: { drift: [] } });
  });

  it("keeps the acknowledgement gate for a refund it is about to settle", async () => {
    // Without `force` the credit is refused: the admin has to know it is touching
    // a customer with a refund open, whether or not the amounts happen to line up.
    expect((await credit(WALLET_SHARE, false)).status).toBe(409);
    expect((await requestRef().get()).get("refundRequest.walletStatus")).toBe(
      "pending"
    );
    expect((await wallet()).balanceMinor).toBe(0);
  });
});
