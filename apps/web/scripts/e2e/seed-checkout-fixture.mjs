#!/usr/bin/env node
/**
 * Seeds a throwaway "awaiting payment" request for the synthetic checkout.
 *
 * Unlike the refund fixture (a request that pretends to have been paid), this
 * one sits at the real start of the payment rail: a quoted request awaiting
 * payment, owned by a customer who exists in Firebase Auth so the spec can
 * sign in as them. The synthetic checkout then drives the real flow —
 * create-order at PayPal, buyer approval in the sandbox, capture — and this
 * fixture is what all of it lands on.
 *
 *   node scripts/e2e/seed-checkout-fixture.mjs >> "$GITHUB_ENV"
 *
 * ---------------------------------------------------------------------------
 * STAGING ONLY. This writes with admin credentials to whatever Firebase
 * project they belong to, and creates an Auth user. `E2E_SEED_CONFIRM` must
 * equal the project id, so pointing it at production takes a deliberate second
 * mistake — the same ignition key the refund seeder carries.
 * ---------------------------------------------------------------------------
 *
 * Required environment:
 *   FIREBASE_ADMIN_PROJECT_ID    target project
 *   E2E_SEED_CONFIRM             must equal FIREBASE_ADMIN_PROJECT_ID
 *   FIREBASE_ADMIN_CLIENT_EMAIL, FIREBASE_ADMIN_PRIVATE_KEY
 *                                staging service account — required against a
 *                                real project, unnecessary when
 *                                FIRESTORE_EMULATOR_HOST is set
 *
 * Optional:
 *   E2E_SEED_GRAND_TOTAL     quote total the order is created from (default 100)
 *   E2E_SEED_REQUEST_ID      reuse a fixed request id (default random)
 *
 * stdout is exactly the `GITHUB_ENV` lines the workflow appends; everything
 * human-readable goes to stderr.
 */
import { normalizePrivateKey } from "../lib/private-key.mjs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const DRY_RUN = process.argv.includes("--dry-run");
const CURRENCY = "USD";

function fail(message) {
  console.error(`seed-checkout-fixture: ${message}`);
  process.exit(1);
}

const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID ?? "";
const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL ?? "";
const privateKey = normalizePrivateKey(process.env.FIREBASE_ADMIN_PRIVATE_KEY);
const confirm = process.env.E2E_SEED_CONFIRM ?? "";
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST ?? "";

if (!projectId) {
  fail("missing FIREBASE_ADMIN_PROJECT_ID (the target project).");
}

if (!emulatorHost && (!clientEmail || !privateKey)) {
  fail(
    "missing FIREBASE_ADMIN_CLIENT_EMAIL or FIREBASE_ADMIN_PRIVATE_KEY. Set " +
      "FIRESTORE_EMULATOR_HOST to seed the local emulator instead."
  );
}

if (confirm !== projectId) {
  fail(
    `E2E_SEED_CONFIRM must equal the target project id ("${projectId}") — ` +
      "it is the second key on the ignition so staging cannot be confused for production."
  );
}

const grandTotal = Number(process.env.E2E_SEED_GRAND_TOTAL ?? 100);
if (!Number.isFinite(grandTotal) || grandTotal <= 0) {
  fail(`E2E_SEED_GRAND_TOTAL must be a positive number.`);
}

const requestId =
  process.env.E2E_SEED_REQUEST_ID || `e2e-checkout-${randomUUID()}`;

/**
 * What create-order needs to price a main payment: a payable status, and a
 * quote whose breakdown carries the grand total. No `expiresAt` — an absent
 * expiry is not an expired one, and the nightly run should not depend on a
 * timestamp that drifts past midnight. No wallet document: the checkout is
 * PayPal-only, which keeps the wallet hold logic out of what this proves.
 */
function buildRequest(now) {
  return {
    userId: null, // filled after the Auth user exists
    userEmail: null,
    status: "awaiting_payment",
    e2eFixture: true,
    currency: CURRENCY,
    items: [
      {
        name: "E2E checkout fixture item",
        quantity: 1,
        unitPrice: grandTotal,
        subtotal: grandTotal,
      },
    ],
    quote: {
      breakdown: {
        grandTotal,
        productsTotal: grandTotal,
        serviceFee: 0,
        domesticShipping: 0,
        internationalShipping: 0,
      },
    },
    createdAt: now,
    updatedAt: now,
  };
}

async function main() {
  const { cert, initializeApp, getApps } = require("firebase-admin/app");
  const { getFirestore, Timestamp } = require("firebase-admin/firestore");
  const { getAuth } = require("firebase-admin/auth");

  if (getApps().length === 0) {
    initializeApp(
      emulatorHost
        ? { projectId }
        : { credential: cert({ projectId, clientEmail, privateKey }) }
    );
  }
  const db = getFirestore();

  // A customer who can actually sign in: the spec drives the real login path,
  // and the password is random per run and only ever lives in this job. The
  // account is created email-verified on purpose — the app refuses payment
  // actions for unverified accounts (EMAIL_VERIFICATION_REQUIRED), and a
  // fixture that cannot pay proves nothing. The Auth emulator answers
  // createUser the same way when e2e-local starts it.
  const password = `e2e-${randomUUID()}`;
  const email = `e2e-checkout-${randomUUID()}@shipin.invalid`;

  const user = await getAuth().createUser({
    email,
    password,
    emailVerified: true,
  });
  const customerId = user.uid;
  const now = Timestamp.now();
  const request = buildRequest(now);
  request.userId = customerId;
  request.userEmail = email;

  const userDoc = {
    role: "customer",
    email,
    displayName: "E2E Checkout Fixture",
    e2eFixture: true,
    createdAt: now,
  };

  await db.collection("users").doc(customerId).set(userDoc);
  await db.collection("requests").doc(requestId).set(request);

  const check = await db.collection("requests").doc(requestId).get();
  const seeded = check.data();
  if (
    !check.exists ||
    seeded?.status !== "awaiting_payment" ||
    seeded?.userId !== customerId
  ) {
    fail(`the fixture at requests/${requestId} did not persist as seeded.`);
  }

  console.error(
    `seeded requests/${requestId} in ${emulatorHost ? "the emulator" : projectId} ` +
      `(quote total ${grandTotal} ${CURRENCY}, customer ${email})`
  );
  console.error(
    `cleanup when convenient: delete requests/${requestId} and users/${customerId}`
  );

  process.stdout.write(
    `E2E_CHECKOUT_REQUEST_ID=${requestId}\n` +
      `E2E_CHECKOUT_CUSTOMER_ID=${customerId}\n` +
      `E2E_CHECKOUT_CUSTOMER_EMAIL=${email}\n` +
      `E2E_CHECKOUT_CUSTOMER_PASSWORD=${password}\n`
  );
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
