#!/usr/bin/env node
/**
 * Ensures the staging admin account the signed-in smoke test logs in as really
 * exists in the staging Firebase project.
 *
 * `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` describe an admin in production, and
 * CI passes them to every environment. In the staging project the address may
 * not exist yet (or may exist as a customer with a different password), and the
 * smoke then fails with auth/invalid-credential - which looks like a bug in the
 * login flow and is not. This upserts the Auth user with that password, marks
 * it verified, and writes the `users/{uid}` profile with role "admin" - the
 * same shape seed-auth-user.mjs writes for the emulators.
 *
 * It never creates a NEW admin address: if the secrets name an address that
 * does not exist, it fails and says so, because guessing which address should
 * be an admin is not a decision for a script.
 *
 * E2E_SEED_CONFIRM must equal FIREBASE_ADMIN_PROJECT_ID, the same ignition key
 * the other staging seeders use, so this cannot be pointed at production by a
 * stray environment.
 *
 * Usage (from apps/web, with the staging service account env):
 *   E2E_SEED_CONFIRM=<project-id> node scripts/e2e/seed-staging-admin.mjs
 *
 * Required environment:
 *   FIREBASE_ADMIN_PROJECT_ID    the staging project
 *   FIREBASE_ADMIN_CLIENT_EMAIL  its service account
 *   FIREBASE_ADMIN_PRIVATE_KEY   its key
 *   E2E_SEED_CONFIRM             must equal FIREBASE_ADMIN_PROJECT_ID
 *   E2E_ADMIN_EMAIL              the admin address to upsert
 *   E2E_ADMIN_PASSWORD           its password
 */
import { initializeApp, cert } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

function fail(message) {
  console.error(`seed-staging-admin: ${message}`);
  process.exit(1);
}

const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID ?? "";
const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL ?? "";
const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY ?? "";
const confirm = process.env.E2E_SEED_CONFIRM ?? "";
const email = process.env.E2E_ADMIN_EMAIL ?? "";
const password = process.env.E2E_ADMIN_PASSWORD ?? "";

if (!projectId || !clientEmail || !privateKey) {
  fail(
    "needs FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL and " +
      "FIREBASE_ADMIN_PRIVATE_KEY (the staging service account)."
  );
}
if (confirm !== projectId) {
  fail(
    `E2E_SEED_CONFIRM must equal the target project id ("${projectId}") — ` +
      "it is the second key on the ignition so staging cannot be confused for production."
  );
}
if (!email || !password) {
  fail(
    "needs E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD — the admin the smoke test signs in as. " +
      "Without them there is nothing to repair and the smoke will skip anyway."
  );
}

const app = initializeApp({
  credential: cert({
    projectId,
    clientEmail,
    privateKey: privateKey.replace(/\\n/g, "\n"),
  }),
});
const auth = getAuth();
const db = getFirestore(app);

let uid;
try {
  const existing = await auth.getUserByEmail(email);
  uid = existing.uid;
  await auth.updateUser(uid, {
    password,
    emailVerified: true,
  });
  console.log(`seed-staging-admin: repaired existing auth user ${email}`);
} catch (error) {
  if (error?.code === "auth/user-not-found") {
    fail(
      `${email} does not exist in ${projectId}. Creating a new admin address ` +
        "is an owner decision — add the user in the Firebase console (or point " +
        "E2E_ADMIN_EMAIL at an existing admin) and re-run."
    );
  }
  fail(`could not read Auth: ${error?.message ?? error}`);
}

await db.collection("users").doc(uid).set(
  {
    email,
    displayName: "Staging Admin",
    role: "admin",
    emailVerified: true,
    updatedAt: FieldValue.serverTimestamp(),
  },
  { merge: true }
);

console.log(`seed-staging-admin: users/${uid} role admin in ${projectId}`);
