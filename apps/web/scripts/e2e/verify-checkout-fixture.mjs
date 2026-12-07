#!/usr/bin/env node
/**
 * Verifies the synthetic checkout fixture actually became a paid request.
 *
 * The Playwright spec asserts the capture API answered success. This reads the
 * Firestore state after the fact with the staging service account, because
 * "the API said 200" and "the request is paid" are different claims: the
 * settlement is what marks the request, writes the payment block and records
 * the capture on the payment order.
 *
 *   node scripts/e2e/verify-checkout-fixture.mjs
 *
 * ---------------------------------------------------------------------------
 * STAGING ONLY — same ignition key as the seeders: E2E_SEED_CONFIRM must equal
 * the target project id.
 * ---------------------------------------------------------------------------
 *
 * Required environment:
 *   E2E_CHECKOUT_REQUEST_ID     the fixture request this run created
 *   FIREBASE_ADMIN_PROJECT_ID   target project
 *   E2E_SEED_CONFIRM            must equal FIREBASE_ADMIN_PROJECT_ID
 *   FIREBASE_ADMIN_CLIENT_EMAIL, FIREBASE_ADMIN_PRIVATE_KEY
 *                               staging service account (or
 *                               FIRESTORE_EMULATOR_HOST for local runs)
 *
 * Optional:
 *   E2E_SEED_GRAND_TOTAL        the quote total the order was created from
 *                               (default 100); the captured amount is asserted
 *                               to be at least this — PayPal's fee is on top
 *                               and ShipIN does not absorb it.
 */
import { normalizePrivateKey } from "../lib/private-key.mjs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function fail(message) {
  console.error(`verify-checkout-fixture: ${message}`);
  process.exit(1);
}

const requestId = process.env.E2E_CHECKOUT_REQUEST_ID ?? "";
const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID ?? "";
const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL ?? "";
const privateKey = normalizePrivateKey(process.env.FIREBASE_ADMIN_PRIVATE_KEY);
const confirm = process.env.E2E_SEED_CONFIRM ?? "";
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST ?? "";
const grandTotal = Number(process.env.E2E_SEED_GRAND_TOTAL ?? 100);

if (!requestId) fail("missing E2E_CHECKOUT_REQUEST_ID.");
if (!projectId) fail("missing FIREBASE_ADMIN_PROJECT_ID.");
if (!emulatorHost && (!clientEmail || !privateKey)) {
  fail("missing FIREBASE_ADMIN_CLIENT_EMAIL or FIREBASE_ADMIN_PRIVATE_KEY.");
}
if (confirm !== projectId) {
  fail(`E2E_SEED_CONFIRM must equal the target project id ("${projectId}").`);
}

async function main() {
  const { cert, initializeApp, getApps } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");

  if (getApps().length === 0) {
    initializeApp(
      emulatorHost
        ? { projectId }
        : { credential: cert({ projectId, clientEmail, privateKey }) }
    );
  }
  const db = getFirestore();

  const snapshot = await db.collection("requests").doc(requestId).get();
  if (!snapshot.exists) {
    fail(`requests/${requestId} does not exist — the fixture vanished.`);
  }

  const request = snapshot.data() ?? {};
  const payment = request.payment ?? {};
  const problems = [];

  if (request.status !== "paid" && request.status !== "purchased") {
    problems.push(
      `status is ${JSON.stringify(request.status)}, expected paid or purchased`
    );
  }

  const amountPaid = Number(payment.amountPaid ?? 0);
  if (!(amountPaid >= grandTotal)) {
    problems.push(
      `payment.amountPaid is ${amountPaid}, expected at least the quote total ${grandTotal}`
    );
  }

  // The capture path writes payment.status "completed" (settleMainPayment);
  // the wallet-complete path is the other legitimate settled shape. The
  // request-level status is the authoritative paid signal - verified above.
  if (payment.status !== "completed" && payment.status !== "paid") {
    problems.push(
      `payment.status is ${JSON.stringify(payment.status)}, expected completed or paid`
    );
  }

  // The payment order document is what ties the PayPal capture to the request.
  const orders = await db
    .collection("paypalPaymentOrders")
    .where("requestId", "==", requestId)
    .get();

  if (orders.empty) {
    problems.push("no paypalPaymentOrders document references this request");
  } else {
    const order = orders.docs[0].data() ?? {};
    if (!order.captureId && !order.capture?.id) {
      problems.push(
        "the payment order carries no captureId — the capture was not recorded"
      );
    }
  }

  if (problems.length > 0) {
    fail(
      `requests/${requestId} did not settle as a paid request:\n  - ${problems.join("\n  - ")}`
    );
  }

  console.error(
    `verified requests/${requestId}: status ${String(request.status)}, ` +
      `amountPaid ${amountPaid}, capture recorded.`
  );
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
