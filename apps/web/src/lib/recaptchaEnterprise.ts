/**
 * Client side of the login risk gate's Phase 2: mint an invisible reCAPTCHA
 * Enterprise token bound to the `login_intent` action.
 *
 * The script is loaded only when a delayed sign-in actually needs it — never
 * on first paint, which is what keeps reCAPTCHA off the landing page and out
 * of the initial bundle (the same reason App Check was made lazy). Every
 * failure path returns null and the caller simply retries without a token:
 * the server keeps the Phase 1 wait, which decays, so a blocked script or a
 * missing key can never lock anyone out.
 */

import { clientEnv } from "@/config/env";

const ENTERPRISE_SCRIPT_URL = "https://www.google.com/recaptcha/enterprise.js";
export const LOGIN_CAPTCHA_ACTION = "login_intent";

interface EnterpriseGrecaptcha {
  enterprise: {
    ready: (cb: () => void) => void;
    execute: (
      siteKey: string,
      options: { action: string }
    ) => Promise<string>;
  };
}

declare global {
  interface Window {
    grecaptcha?: EnterpriseGrecaptcha;
  }
}

let scriptPromise: Promise<void> | null = null;

function siteKey(): string | null {
  const key = clientEnv.NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY?.trim();
  return key ? key : null;
}

/** Load the Enterprise script once; resolve whether it is ready to execute. */
function loadEnterpriseScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));

  if (window.grecaptcha?.enterprise) return Promise.resolve();

  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${ENTERPRISE_SCRIPT_URL}?render=${encodeURIComponent(siteKey() ?? "")}`;
    script.async = true;
    script.addEventListener("load", () => resolve());
    script.addEventListener("error", () => {
      // Allow a later retry: a transient network failure should not wedge the
      // gate for the lifetime of the tab.
      scriptPromise = null;
      reject(new Error("recaptcha script failed to load"));
    });
    document.head.appendChild(script);
  });

  return scriptPromise;
}

/**
 * A token bound to `login_intent`, or null when one could not be minted.
 *
 * Null is a normal answer, not an error: the server answers a token-less
 * retry with the plain Phase 1 delay.
 */
export async function executeLoginCaptcha(): Promise<string | null> {
  const key = siteKey();
  if (!key) return null;

  try {
    await loadEnterpriseScript();

    const grecaptcha = window.grecaptcha;
    if (!grecaptcha?.enterprise) return null;

    return await new Promise<string | null>((resolve) => {
      grecaptcha.enterprise.ready(async () => {
        try {
          const token = await grecaptcha.enterprise.execute(key, {
            action: LOGIN_CAPTCHA_ACTION,
          });
          resolve(token || null);
        } catch {
          resolve(null);
        }
      });
    });
  } catch {
    return null;
  }
}
