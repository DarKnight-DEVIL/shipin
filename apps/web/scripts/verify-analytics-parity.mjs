import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const app = initializeApp({ projectId: "demo-shipin" });
const db = getFirestore();

const now = new Date();

// Seed 4 paid requests
const requests = [
  {
    id: "req-1",
    userId: "u_alice",
    status: "paid",
    createdAt: new Date("2026-01-15T00:00:00Z"),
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
  },
  {
    id: "req-2",
    userId: "u_alice",
    status: "paid",
    createdAt: new Date("2026-01-20T00:00:00Z"),
    payment: { amount: 80 },
    quote: {
      breakdown: {
        grandTotal: 70,
        serviceFee: 7,
        productsTotal: 55,
        domesticShipping: 4,
        internationalShipping: 4,
      },
    },
  },
  {
    id: "req-3",
    userId: "u_bob",
    status: "paid",
    createdAt: new Date("2026-02-10T00:00:00Z"),
    payment: { amount: 100 },
    quote: {
      breakdown: {
        grandTotal: 90,
        serviceFee: 9,
        productsTotal: 70,
        domesticShipping: 5,
        internationalShipping: 6,
      },
    },
  },
  {
    id: "req-4",
    userId: "u_bob",
    status: "paid",
    createdAt: new Date("2026-02-15T00:00:00Z"),
    payment: { amount: 20 },
    quote: {
      breakdown: {
        grandTotal: 18,
        serviceFee: 2,
        productsTotal: 12,
        domesticShipping: 2,
        internationalShipping: 2,
      },
    },
  },
];

// Write requests
for (const req of requests) {
  await db.collection("requests").doc(req.id).set(req);
  console.log(
    `✅ Seeded ${req.id} (userId=${req.userId}, amount=${req.payment.amount})`
  );
}

console.log(`\n✅ Seeded ${requests.length} paid requests\n`);

// Run migration 009 backfill
console.log("▶ Running migration 009 backfill...");
const { execSync } = await import("node:child_process");
execSync(
  "node --env-file-if-exists=.env.local scripts/migrations/migration-runner.ts 009-analytics-counters",
  {
    cwd: "C:/Users/darkn/shipin/apps/web",
    env: {
      ...process.env,
      FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
      FIREBASE_ADMIN_PROJECT_ID: "demo-shipin",
    },
    encoding: "utf8",
    stdio: "inherit",
  }
);
console.log("✅ Backfill complete\n");

// Run --verify
console.log("▶ Running --verify (4-request baseline)...");
try {
  execSync(
    "node --env-file-if-exists=.env.local scripts/migrations/migration-runner.ts 009-analytics-counters --dry-run --verify",
    {
      cwd: "C:/Users/darkn/shipin/apps/web",
      env: {
        ...process.env,
        FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
        FIREBASE_ADMIN_PROJECT_ID: "demo-shipin",
      },
      encoding: "utf8",
      stdio: "inherit",
    }
  );
  console.log("✅ 4-request baseline: exit 0, 0 drift\n");
} catch (e) {
  console.log(`❌ 4-request baseline: exit ${e.status}\n`);
}

// Add 5th request
const fifth = {
  id: "req-5",
  userId: "u_bob",
  status: "paid",
  createdAt: new Date("2026-02-20T00:00:00Z"),
  payment: { amount: 30 },
  quote: {
    breakdown: {
      grandTotal: 27,
      serviceFee: 3,
      productsTotal: 20,
      domesticShipping: 2,
      internationalShipping: 2,
    },
  },
};
await db.collection("requests").doc(fifth.id).set(fifth);
console.log(`✅ Added 5th request (req-5, userId=u_bob, amount=30)\n`);

// Run --verify again (should show drift)
console.log("▶ Running --verify (5-request drift)...");
try {
  execSync(
    "node --env-file-if-exists=.env.local scripts/migrations/migration-runner.ts 009-analytics-counters --dry-run --verify",
    {
      cwd: "C:/Users/darkn/shipin/apps/web",
      env: {
        ...process.env,
        FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
        FIREBASE_ADMIN_PROJECT_ID: "demo-shipin",
      },
      encoding: "utf8",
      stdio: "inherit",
    }
  );
  console.log("✅ 5-request drift: exit 0 (unexpected - should drift)\n");
} catch (e) {
  console.log(
    `❌ 5-request drift: exit ${e.status} (expected - drift detected)\n`
  );
}

// Apply erasure: remove req-1 (alice's) and compute delta
console.log("▶ Applying erasure for req-1 (u_alice)...");
const aliceReq = await db.collection("requests").doc("req-1").get();
const aliceData = aliceReq.data();
if (aliceData) {
  // Compute delta: paid → unknown
  const { requestCounterDelta, applyRequestCounterDelta } =
    await import("@/lib/analytics/requestCounters");
  // For erase: before = request data, after = null
  const delta = requestCounterDelta(aliceData, null);
  console.log("   Delta:", JSON.stringify(delta));
  // Apply delta
  const counterBatch = db.batch();
  const writer = { set: counterBatch.set.bind(counterBatch) };
  applyRequestCounterDelta(writer, delta);
  // Also anonymise the request (delete it for simplicity in emulator)
  counterBatch.delete(db.collection("requests").doc("req-1"));
  await counterBatch.commit();
  console.log("✅ Erasure applied for req-1\n");
}

// Run --verify post-erase
console.log("▶ Running --verify (post-erase)...");
try {
  execSync(
    "node --env-file-if-exists=.env.local scripts/migrations/migration-runner.ts 009-analytics-counters --dry-run --verify",
    {
      cwd: "C:/Users/darkn/shipin/apps/web",
      env: {
        ...process.env,
        FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
        FIREBASE_ADMIN_PROJECT_ID: "demo-shipin",
      },
      encoding: "utf8",
      stdio: "inherit",
    }
  );
  console.log("✅ Post-erase: exit 0, 0 drift (parity restored)\n");
} catch (e) {
  console.log(`❌ Post-erase: exit ${e.status} (drift detected)\n`);
}

console.log("🏁 Verification complete!");
