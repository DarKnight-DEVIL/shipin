import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";

/**
 * Unit tests for the client side of the Phase 2 captcha waiver.
 *
 * The contract under test: every failure path — missing site key, blocked
 * script, missing grecaptcha, a throwing execute, an empty token — resolves
 * to null, and the caller retries without a token so the server keeps the
 * Phase 1 wait. Null is a normal answer, never an exception.
 */

const h = vi.hoisted(() => ({
  env: { siteKey: "" as string },
}));

vi.mock("@/config/env", () => ({
  get clientEnv() {
    return { NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY: h.env.siteKey };
  },
}));

/**
 * Imported fresh in every test. The module keeps a module-level script cache,
 * and a static import would keep pointing at the FIRST instance across
 * `vi.resetModules()` — so whichever test ran earlier in the file coloured the
 * ones after it. That is exactly what the nightly shuffled run caught: with
 * `mints a token` running after a test that had already resolved the cached
 * promise, the script was never appended and the call answered null.
 */
type RecaptchaModule = typeof import("./recaptchaEnterprise");
let mod: RecaptchaModule;

/**
 * Minimal DOM stand-in: one script element whose listeners we control. When
 * `grecaptcha` is provided, appendChild installs it on window before firing
 * `load` — mimicking the Enterprise script defining the global.
 */
function useFakeDom(
  grecaptcha?: { execute: ReturnType<typeof vi.fn> },
  opts: { failLoad?: boolean } = {}
) {
  const listeners: Record<string, Array<() => void>> = {};
  const created: Array<{ src: string }> = [];

  const fakeScript = {
    src: "",
    addEventListener: (type: string, cb: () => void) => {
      (listeners[type] ??= []).push(cb);
    },
  };

  vi.stubGlobal("window", {});

  vi.stubGlobal("document", {
    createElement: vi.fn(() => {
      const el = { ...fakeScript };
      created.push(el);
      return el;
    }),
    head: {
      appendChild: vi.fn(() => {
        // The browser fires `load` asynchronously after appending, by which
        // time the script has defined window.grecaptcha. `failLoad` simulates
        // a network failure instead.
        queueMicrotask(() => {
          if (!opts.failLoad && grecaptcha) {
            (window as { grecaptcha?: unknown }).grecaptcha = {
              enterprise: {
                ready: (cb: () => void) => cb(),
                execute: grecaptcha.execute,
              },
            };
          }
          listeners[opts.failLoad ? "error" : "load"]?.forEach((cb) => cb());
        });
      }),
    },
  });

  return { created, listeners };
}

/** A grecaptcha execute stub whose promise resolves with the given token. */
function grecaptchaExecute(token: string | Error) {
  return vi.fn(async () => {
    if (token instanceof Error) throw token;
    return token;
  });
}

beforeEach(async () => {
  vi.resetModules();
  h.env.siteKey = "test-site-key";
  mod = await import("./recaptchaEnterprise");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("executeLoginCaptcha", () => {
  it("returns null without a site key and never touches the DOM", async () => {
    h.env.siteKey = "";
    const { created } = useFakeDom();

    await expect(mod.executeLoginCaptcha()).resolves.toBeNull();
    expect(created).toHaveLength(0);
  });

  it("mints a token bound to the login_intent action", async () => {
    const execute = grecaptchaExecute("token-1");
    const { created } = useFakeDom({ execute });

    await expect(mod.executeLoginCaptcha()).resolves.toBe("token-1");

    expect(created).toHaveLength(1);
    expect(created[0].src).toContain("www.google.com/recaptcha/enterprise.js");
    expect(created[0].src).toContain("render=test-site-key");
    expect(execute).toHaveBeenCalledWith("test-site-key", {
      action: mod.LOGIN_CAPTCHA_ACTION,
    });
  });

  it("returns null when the script fails to load, then retries on the next call", async () => {
    // The retry behaviour lives in module-level state (the cached script
    // promise), so each phase needs its own import.
    vi.resetModules();
    mod = await import("./recaptchaEnterprise");

    // First call: the script errors out -> null, and the failure resets the
    // cached promise so a later attempt can try again.
    useFakeDom(undefined, { failLoad: true });
    await expect(mod.executeLoginCaptcha()).resolves.toBeNull();

    // Second call: a fresh script element is created (the failure did not
    // wedge the gate for the lifetime of the tab) and this time it loads and
    // mints a token.
    vi.resetModules();
    mod = await import("./recaptchaEnterprise");
    const execute = grecaptchaExecute("token-2");
    useFakeDom({ execute });

    await expect(mod.executeLoginCaptcha()).resolves.toBe("token-2");
    expect(execute).toHaveBeenCalled();
  });

  it("returns null when the script loads but grecaptcha never appears", async () => {
    useFakeDom();

    await expect(mod.executeLoginCaptcha()).resolves.toBeNull();
  });

  it("returns null when execute throws", async () => {
    useFakeDom({ execute: grecaptchaExecute(new Error("bot detected")) });

    await expect(mod.executeLoginCaptcha()).resolves.toBeNull();
  });

  it("returns null when execute resolves an empty token", async () => {
    useFakeDom({ execute: grecaptchaExecute("") });

    await expect(mod.executeLoginCaptcha()).resolves.toBeNull();
  });

  it("returns null outside a browser (no window)", async () => {
    // Node test environment: no window global exists at all.
    h.env.siteKey = "test-site-key";

    await expect(mod.executeLoginCaptcha()).resolves.toBeNull();
  });
});
