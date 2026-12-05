import { defineConfig } from "vitest/config";
import path from "path";

/**
 * Firestore security-rules suite.
 *
 * Deliberately separate from `vitest.config.ts`: these tests need the Firestore
 * emulator (Java) and the `firebase emulators:exec` wrapper, so they must not
 * run as part of `npm test`. Run them with:
 *
 *   npm run test:rules
 *
 * They exercise the real `firestore.rules` file through the emulator. The
 * generic suite's `src/lib/firestoreRules.test.ts` re-implements the rules in
 * JavaScript, so it cannot catch a regression in the rules themselves.
 */
export default defineConfig({
  resolve: {
    alias: {
      // The registry concurrency test drives the real route handlers, so the
      // same aliases the app build uses apply here too.
      "@": path.resolve(__dirname, "./src"),
      // `server-only` throws outside a React Server Component bundle.
      "server-only": path.resolve(__dirname, "./vitest.server-only-stub.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/rules/**/*.test.ts"],
    /*
     * `@/config/env` validates every NEXT_PUBLIC_* value while the module is
     * evaluated, so any suite that imports a route handler pulls it in. The
     * unit suite hides this by mocking `@/config/env` in `vitest.setup.ts`;
     * these suites drive the real handlers, so they get real-shaped values
     * instead of a mock. Without them, whole files fail to import.
     */
    env: {
      NEXT_PUBLIC_PAYPAL_CLIENT_ID: "test-client-id",
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      NEXT_PUBLIC_FIREBASE_API_KEY: "test-key",
      NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "test.firebaseapp.com",
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: "test-project",
      NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "123456",
      NEXT_PUBLIC_FIREBASE_APP_ID: "1:123456:web:abcdef",
      NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY: "",
      NEXT_PUBLIC_FIREBASE_APP_CHECK_DEBUG: "",
      NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: "",
      NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: "",
    },
    // One emulator instance holds all state: run files serially, never in
    // parallel, or one file's `clearFirestore()` wipes another's fixtures.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
