import { initializeApp, getApps, getApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import type { AppCheck } from "firebase/app-check";

import { childLogger } from "@/lib/logger";

import { clientEnv } from "@/config/env";

/**
 * Firebase client app + auth.
 *
 * Firestore deliberately lives in `./firebaseDb`: this module is imported by
 * the root layout (through the auth redirect handler) and by every page that
 * only needs a session, and a single static import of `firebase/firestore`
 * here would ship the whole Firestore SDK (~170 KB gzip) to every route,
 * including the public landing, tracking and login pages.
 *
 * Initialization stays lazy so build-time page-data collection, which imports
 * server routes that never touch the client SDK, does not validate client env.
 */
let app: FirebaseApp | null = null;
let _auth: Auth | null = null;
let appCheck: AppCheck | null = null;
let appCheckInit: Promise<void> | null = null;
let appCheckStarted = false;
let readAppCheckToken:
  | ((instance: AppCheck, forceRefresh?: boolean) => Promise<{ token: string }>)
  | null = null;

/**
 * Start Firebase App Check with reCAPTCHA (Enterprise or classic v3, chosen by
 * `NEXT_PUBLIC_FIREBASE_APP_CHECK_PROVIDER`).
 *
 * Loaded through a dynamic import on purpose: the SDK is only needed once a
 * browser session exists, and a static import would pull it into the landing
 * page bundle for visitors who never sign in.
 *
 * App Check must be initialized before the first Auth request, otherwise that
 * request carries no token and is rejected while the project enforces App
 * Check. `ensureFirebaseApp` therefore starts this as soon as the app is
 * created, and the Auth views only mount after that.
 */
function startAppCheck(firebaseApp: FirebaseApp): void {
  if (typeof window === "undefined" || appCheckInit) return;
  appCheckStarted = true;

  const siteKey = clientEnv.NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY;

  /*
   * Two debug paths, both resolved before initializeAppCheck:
   *
   *   - the build flag set to "true" asks the SDK to generate a token and
   *     print it, for a manual run against a project the developer can
   *     register that token on;
   *   - a test harness (CI) can inject a FIXED, already-registered token as
   *     window.FIREBASE_APPCHECK_DEBUG_TOKEN before the app loads. That is
   *     how the staging smoke passes App Check from a runner reCAPTCHA
   *     Enterprise cannot attest. The token never lives in the deployment's
   *     bundle — it arrives only in the harness's own browser session — and
   *     it is revocable in the Firebase console.
   */
  const injectedDebugToken = (
    window as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: unknown }
  ).FIREBASE_APPCHECK_DEBUG_TOKEN;
  const debugAuto = clientEnv.NEXT_PUBLIC_FIREBASE_APP_CHECK_DEBUG === "true";

  if (!siteKey && !debugAuto && typeof injectedDebugToken !== "string") {
    if (clientEnv.NODE_ENV === "production") {
      const fbcLogger = childLogger({ service: "app-check" });
      fbcLogger.warn(
        "[app-check] NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY is not set. " +
          "Sign-in and API calls will fail while this Firebase project enforces App Check."
      );
    }
    return;
  }

  appCheckInit = import("firebase/app-check")
    .then(
      ({
        initializeAppCheck,
        ReCaptchaEnterpriseProvider,
        ReCaptchaV3Provider,
        getToken,
      }) => {
        readAppCheckToken = getToken;

        // Enterprise needs an active billing account on the Google Cloud project;
        // classic v3 does not. The provider must match the site key — exchanging
        // one kind through the other's provider gets a 400 from the App Check
        // backend on every attempt — so this is configuration, not a constant.
        const useV3 =
          clientEnv.NEXT_PUBLIC_FIREBASE_APP_CHECK_PROVIDER.trim().toLowerCase() ===
          "v3";

        if (debugAuto && typeof injectedDebugToken !== "string") {
          // Must be assigned before initializeAppCheck: the SDK then exchanges a
          // locally generated debug token instead of calling reCAPTCHA. The token
          // still has to be registered under App Check → Debug tokens.
          (
            self as unknown as Record<string, unknown>
          ).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
        }

        appCheck = initializeAppCheck(firebaseApp, {
          // Provider follows the key, never the other way round: exchanging one
          // kind through the other's provider gets a 400 from the App Check
          // backend on every attempt, throttles, and blocks every enforced call.
          // With a debug token the SDK never calls the provider, so a
          // deployment without a site key only needs a placeholder here.
          provider: useV3
            ? new ReCaptchaV3Provider(siteKey || "debug-token-only")
            : new ReCaptchaEnterpriseProvider(siteKey || "debug-token-only"),
          // Refresh in the background so a long-lived tab never sends a stale token.
          isTokenAutoRefreshEnabled: true,
        });
      }
    )
    .catch((error: unknown) => {
      // A failed init must not break sign-in: the request still goes out and
      // either succeeds (enforcement off) or fails with a clear App Check error.
      appCheckInit = null;
      appCheckFailureDetail = describeAppCheckError(error);
      console.error(
        "[app-check] Initialization failed; requests will be rejected while enforcement is on:",
        error
      );
    });
}

/**
 * Why the last App Check token attempt failed, for display in the UI.
 *
 * The console line is invisible to whoever is locked out, and the generic
 * "App verification failed" banner cannot distinguish a blocked reCAPTCHA, a
 * key that does not allow this domain, an exhausted quota, or a debug token
 * that was never registered. Those need different fixes, so the reason is kept
 * here and shown next to the banner.
 */
let appCheckFailureDetail: string | null = null;

function describeAppCheckError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" && code
      ? `${code}: ${error.message}`
      : error.message;
  }
  return String(error);
}

/**
 * Starts App Check if the client app exists and it has not started already.
 *
 * Called from the two places that actually need an attestation: the first API
 * token request (`getAppCheckToken`) and Firestore, whose requests carry the
 * token automatically once App Check is initialised. Safe to call repeatedly
 * and from any page - `startAppCheck` is a no-op once it has run or failed.
 */
export function ensureAppCheckStarted(): void {
  if (app) startAppCheck(app);
}

/**
 * Whether App Check has been started (successfully or not).
 *
 * Exists so the start policy can be asserted: the failure path clears
 * `appCheckInit`, which would make "did we start?" indistinguishable from
 * "did we ever try?".
 */
export function isAppCheckStarted(): boolean {
  return appCheckStarted;
}

/** The last App Check failure, or null when the last attempt succeeded. */
export function getAppCheckFailureDetail(): string | null {
  return appCheckFailureDetail;
}

/**
 * The current App Check token, or null when App Check is not configured.
 *
 * Sent as `X-Firebase-AppCheck` on every API call so the server can verify it:
 * the Admin SDK bypasses Firebase's own enforcement, so nothing else would.
 */
/**
 * Read the App Check token, or null when App Check is not configured.
 *
 * `forceRefresh` asks the SDK to mint a new token instead of returning the one
 * it cached. A cached token can be the very reason a request was rejected —
 * expired, or issued before the device's attestation changed — so the retry
 * path passes true once before giving up.
 */
export async function getAppCheckToken(
  forceRefresh = false
): Promise<string | null> {
  // First token request is what starts App Check. Doing it here rather than at
  // app init keeps reCAPTCHA Enterprise (~360 KB, and a live call to Firebase)
  // off every page that never talks to the API - the landing page, tracking,
  // and login all render without it.
  ensureAppCheckStarted();
  if (!appCheckInit) return null;

  await appCheckInit;
  if (!appCheck || !readAppCheckToken) return null;

  try {
    const { token } = await readAppCheckToken(appCheck, forceRefresh);
    if (token) {
      appCheckFailureDetail = null;
      return token;
    }
    appCheckFailureDetail = "App Check returned no token.";
    return null;
  } catch (error) {
    console.error("[app-check] Could not obtain a token:", error);
    appCheckFailureDetail = describeAppCheckError(error);
    return null;
  }
}

/** Initializes the client app once and returns it with its auth instance. */
export function ensureFirebaseApp(): { app: FirebaseApp; auth: Auth } {
  if (app === null) {
    const firebaseConfig = {
      apiKey: clientEnv.NEXT_PUBLIC_FIREBASE_API_KEY,
      // Same-origin authDomain. The auth helper (/__/auth handler + iframe)
      // must be served from this app's own origin: on any other host the
      // browser partitions the helper's third-party storage and sign-in
      // results never reach the page (silent sign-out after the redirect
      // back from Google). next.config.ts proxies /__/auth to the real
      // helper on <project>.firebaseapp.com, so using the current host here
      // keeps the whole flow same-origin in every https deployment.
      // HTTPS-only on purpose: on http://localhost:3000 the hostname loses
      // the port, the SDK would target https://localhost (nothing there),
      // and local dev has no TLS anyway — dev keeps the configured domain.
      authDomain:
        typeof window !== "undefined" && window.location.protocol === "https:"
          ? window.location.hostname
          : clientEnv.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
      projectId: clientEnv.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
      messagingSenderId: clientEnv.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
      appId: clientEnv.NEXT_PUBLIC_FIREBASE_APP_ID,
    };
    app = getApps().length ? getApp() : initializeApp(firebaseConfig);
    _auth = getAuth(app);

    // Local E2E only. Without this the sign-in specs need a real staging
    // account; with it they sign in against the Auth emulator, whose tokens the
    // Admin SDK also accepts (FIREBASE_AUTH_EMULATOR_HOST). Browser-only: the
    // emulator connection has no meaning in a server render.
    // Optional, and `undefined` at runtime when the build set no value: the
    // bundler leaves a runtime `process.env` read for it instead of inlining
    // the `''` default from `clientEnv`. See the same guard in `./firebaseDb`.
    const authEmulatorHost =
      clientEnv.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST?.trim() ?? "";
    if (authEmulatorHost && typeof window !== "undefined") {
      connectAuthEmulator(_auth, `http://${authEmulatorHost}`, {
        disableWarnings: true,
      });
    }
  }

  // Both are assigned together above; this narrows them for callers.
  if (!app || !_auth) {
    throw new Error("Firebase client failed to initialize.");
  }

  return { app, auth: _auth };
}

export const getFirebaseAuth = () => ensureFirebaseApp().auth;

/**
 * Lazy `Auth` handle.
 *
 * Constructing the proxy does not touch Firebase, so importing this module no
 * longer initializes the client and validates every `NEXT_PUBLIC_*` variable at
 * module load. Build-time page-data collection and server routes that import
 * shared helpers stay free of client env; the first property access creates the
 * app.
 *
 * `_delegate` is special-cased because Firebase's public auth functions
 * normalize their argument with `auth._delegate ?? auth`; without it they would
 * keep operating on the proxy rather than the real instance.
 */
export const auth: Auth = new Proxy({} as Auth, {
  get(_target, property) {
    const instance = ensureFirebaseApp().auth;
    if (property === "_delegate") return instance;

    const value = (instance as unknown as Record<PropertyKey, unknown>)[
      property
    ];
    return typeof value === "function" ? value.bind(instance) : value;
  },
  set(_target, property, value) {
    (ensureFirebaseApp().auth as unknown as Record<PropertyKey, unknown>)[
      property
    ] = value;
    return true;
  },
  has(_target, property) {
    return property in (ensureFirebaseApp().auth as object);
  },
});
