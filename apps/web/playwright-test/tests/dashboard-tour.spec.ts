/**
 * Dashboard tour — first visit, saved as seen, and replay.
 *
 * Runs signed in through the real login page and dashboard, against staging or
 * the local Auth + Firestore emulators (`npm run test:e2e:local -- --signed-in`).
 * Each Playwright test gets a fresh browser context, so the tour has no saved
 * "seen" key: that is what "a new user" means here. No account is created and
 * nothing is written to Firestore.
 *
 * Required environment:
 *   BASE_URL            staging origin, or localhost with the emulators
 *   E2E_ADMIN_EMAIL     admin account (staging) or the seeded emulator user
 *   E2E_ADMIN_PASSWORD  its password
 */
import { test, expect } from "@playwright/test";

import { CONSENT_STORAGE_KEY, buildConsent } from "../../src/lib/consent";
import { injectAppCheckDebugToken } from "../support/appCheckDebugToken";

const env = process.env;
const baseUrl = env.BASE_URL ?? "";
const isRemoteTarget = !!baseUrl && !baseUrl.startsWith("http://localhost");
const email = env.E2E_ADMIN_EMAIL ?? "";
const password = env.E2E_ADMIN_PASSWORD ?? "";
const authEmulator = env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST ?? "";

const TOUR_KEY_PREFIX = "shipin:dashboard-tour:v1:";

const missing = [
  !isRemoteTarget &&
    !authEmulator &&
    "BASE_URL (staging) or NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST (local)",
  !email && "E2E_ADMIN_EMAIL",
  !password && "E2E_ADMIN_PASSWORD",
].filter(Boolean) as string[];

test.describe("Dashboard tour", () => {
  test.skip(missing.length > 0, `dashboard tour needs: ${missing.join(", ")}`);

  test.setTimeout(120_000);

  test("a new user sees four steps, the tour is saved as seen, and Replay tour opens it again", async ({
    page,
  }) => {
    await injectAppCheckDebugToken(page);

    // Fresh context = no tour "seen" key. Record consent before load so the
    // fixed cookie banner cannot cover the Shortcuts replay button.
    await page.addInitScript(
      ({ key, value }) => window.localStorage.setItem(key, value),
      {
        key: CONSENT_STORAGE_KEY,
        value: JSON.stringify(buildConsent("accepted")),
      }
    );

    await page.goto("/login");

    // Wait for the login form to render before choosing between its two views.
    await page.waitForSelector(
      'input[type="email"], button:has-text("Sign in with email")'
    );
    const emailInput = page.locator('input[type="email"]');
    if ((await emailInput.count()) === 0) {
      await page.getByRole("button", { name: "Sign in with email" }).click();
    }
    await expect(emailInput).toBeVisible();
    await emailInput.fill(email);
    await page.locator('input[type="password"]').fill(password);
    const loginUrl = page.url();
    await page.locator('button[type="submit"]').click();
    // A successful sign-in leaves /login: either for the admin area, or, for a
    // seeded admin with no second factor, for /login?next=... after the admin
    // gate bounces. A failed sign-in stays on the same URL.
    await page.waitForURL((url) => url.href !== loginUrl, { timeout: 60_000 });

    expect(
      await page.evaluate(
        (prefix) =>
          Object.keys(window.localStorage).filter((key) =>
            key.startsWith(prefix)
          ),
        TOUR_KEY_PREFIX
      )
    ).toEqual([]);

    await page.goto("/dashboard");

    const popover = page.locator(".driver-popover");
    await expect(popover).toBeVisible({ timeout: 30_000 });

    const steps = [
      { title: "Start a request", progress: "1 of 4" },
      { title: "Shipments at a glance", progress: "2 of 4" },
      { title: "Your requests", progress: "3 of 4" },
      { title: "Shortcuts", progress: "4 of 4" },
    ];
    for (const [index, step] of steps.entries()) {
      await expect(popover.locator(".driver-popover-title")).toHaveText(
        step.title
      );
      await expect(popover.locator(".driver-popover-progress-text")).toHaveText(
        step.progress
      );
      const next = popover.locator(".driver-popover-next-btn");
      await expect(next).toHaveText(
        index === steps.length - 1 ? "Done" : "Next"
      );
      await next.click();
    }

    await expect(popover).toHaveCount(0);
    const saved = await page.evaluate(
      (prefix) =>
        Object.entries(window.localStorage).filter(([key]) =>
          key.startsWith(prefix)
        ),
      TOUR_KEY_PREFIX
    );
    expect(saved).toHaveLength(1);
    expect(saved[0][1]).toBe("1");
    expect(
      await page.evaluate(() => document.body.innerText),
      "the dashboard tripped its error boundary"
    ).not.toContain("Something went wrong");

    // Replay from the Shortcuts area, even though the tour is already seen.
    const replay = page.getByRole("button", { name: "Replay tour" });
    await expect(replay).toBeVisible();
    await replay.click();

    await expect(popover).toBeVisible();
    await expect(popover.locator(".driver-popover-title")).toHaveText(
      "Start a request"
    );
    await expect(popover.locator(".driver-popover-progress-text")).toHaveText(
      "1 of 4"
    );
  });
});
