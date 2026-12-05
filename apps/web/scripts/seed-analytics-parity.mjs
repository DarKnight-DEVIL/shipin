import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

initializeApp({ projectId: "demo-shipin" });
const db = getFirestore();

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

for (const req of requests) {
  await db.collection("requests").doc(req.id).set(req);
  console.log(
    `✅ Seeded ${req.id} (userId=${req.userId}, amount=${req.payment.amount})`
  );
}

console.log(`\n✅ Seeded ${requests.length} paid requests`);
process.exit(0);
