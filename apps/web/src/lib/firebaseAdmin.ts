import "server-only";

import {
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from "firebase-admin/app";

import { getFirestore, initializeFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { serverEnv } from "@/config/env";
import { normalizePrivateKey } from "@/lib/privateKey";
import { isCloudflareWorkers } from "./runtime";
import { ShipINError } from "@/utils/errors";

/**
 * The initialized admin app, created on first use.
 *
 * Exported because anything that needs a service from the Admin SDK must
 * name this app explicitly. `getAppCheck()` with no argument looks up the
 * *default* app, and this module never creates one - it initializes lazily,
 * on the first `adminDb`/`adminAuth` access - so a service resolved by
 * default fails with "app/no-app" instead of verifying anything.
 */
export function ensureAdminApp(): App {
  if (getApps().length > 0) {
    return getApps()[0]!;
  }

  /*
   * Emulator mode (local E2E) decides everything, so it is checked before any
   * required value is read: an emulator run has no service account and often no
   * project id either, and reading either one throws before this branch could be
   * reached. Never set on a deployment, so production still requires the trio.
   */
  if (process.env.FIRESTORE_EMULATOR_HOST?.trim()) {
    return initializeApp({
      projectId: process.env.FIREBASE_ADMIN_PROJECT_ID?.trim() || "demo-shipin",
    });
  }

  const projectId = serverEnv.FIREBASE_ADMIN_PROJECT_ID;

  // Tolerates real newlines, `\n` escapes, the double-escaped `\\n` that
  // `.env.local` stores, and base64-encoded keys — see privateKey.ts.
  const privateKey = normalizePrivateKey(serverEnv.FIREBASE_ADMIN_PRIVATE_KEY);
  const clientEmail = serverEnv.FIREBASE_ADMIN_CLIENT_EMAIL;

  if (!projectId || !clientEmail || !privateKey) {
    // Must be a ShipINError: `toShipINError` only maps Error instances and
    // would turn this into a generic INTERNAL_ERROR, hiding the real cause.
    throw new ShipINError(
      "Missing Firebase Admin environment variables. Set FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL, and FIREBASE_ADMIN_PRIVATE_KEY.",
      "CONFIG_ERROR",
      500
    );
  }

  const serviceAccount: ServiceAccount = {
    projectId,
    clientEmail,
    privateKey,
  };

  return initializeApp({
    credential: cert(serviceAccount),
  });
}

/**
 * Cloudflare Workers detection (the check Cloudflare itself recommends).
 * Under workerd only the REST transport works; on Node the default gRPC
 * transport stays exactly as it is, so the Vercel deployment - including the
 * money paths - keeps its transport across the migration.
 *
 * Re-exported from `lib/runtime.ts` so existing imports keep working.
 */
export { isCloudflareWorkers } from "./runtime";

function createAdminDb() {
  if (isCloudflareWorkers()) {
    /*
     * Firestore's default gRPC transport needs Node TCP sockets, which
     * workerd does not provide. preferRest swaps the transport for REST and
     * supports the operations this app uses (get, set, update, runTransaction);
     * it does not support realtime listeners, which server-side code does
     * not use. Verified against the firebase-admin Workers guidance before
     * the first Workers deploy.
     */
    return initializeFirestore(ensureAdminApp(), { preferRest: true });
  }
  return getFirestore(ensureAdminApp());
}

function createAdminAuth() {
  return getAuth(ensureAdminApp());
}

// Lazy getters — only initialize when an API route actually runs
export const adminDb = new Proxy({} as ReturnType<typeof getFirestore>, {
  get(_target, prop, receiver) {
    const db = createAdminDb();
    const value = Reflect.get(db, prop, receiver);
    return typeof value === "function" ? value.bind(db) : value;
  },
});

export const adminAuth = new Proxy({} as ReturnType<typeof getAuth>, {
  get(_target, prop, receiver) {
    const auth = createAdminAuth();
    const value = Reflect.get(auth, prop, receiver);
    return typeof value === "function" ? value.bind(auth) : value;
  },
});
