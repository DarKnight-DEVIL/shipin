/**
 * Page-level accessibility checks.
 *
 * The component suites cannot see contrast, landmarks, heading order or form
 * labels as rendered; axe can. These are the public pages, so the check runs
 * without an Auth emulator and without a seeded account. Only `serious` and
 * `critical` findings fail: `minor`/`moderate` are reported by axe as advisory
 * and would make the gate noisy enough to be ignored.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { expect, test, type Page } from "@playwright/test";

import { CONSENT_STORAGE_KEY, CONSENT_VERSION } from "../../src/lib/consent";

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve("axe-core"), "utf8");

/*
 * axe is injected into the page as an inline script, and these pages now carry a
 * script-src of exact hashes with no 'unsafe-inline' (see inject-static-csp.mjs),
 * so the injection is refused before a single rule runs.
 *
 * Bypassing CSP for this spec is the honest fix: the check is about contrast,
 * landmarks and labels, not about the policy, and the policy has its own coverage
 * in hydration.spec.ts (the served header and meta are asserted per route). The
 * alternative - relaxing the shipped policy so a test harness can run - would
 * weaken the product to suit the tooling.
 */
test.use({ bypassCSP: true });

/*
 * The legal pages are here because they are the ones customers actually read
 * when money is at stake, and because they share the prose-link and muted-text
 * styling that had already failed AA on the landing page. Widening this list is
 * the cheapest way to keep that honest.
 *
 * This list must cover every entry in `INDEXABLE_ROUTES` (`src/config/seo.ts`):
 * a page a search engine may index is, by definition, a page a plaintiff's
 * scan will find. Ten marketing routes — pricing, the calculator, the two
 * "alternative" pages and the six corridor pages — previously appeared in the
 * sitemap without ever being scanned here.
 */
const PUBLIC_PAGES = [
  "/",
  "/login",
  "/track",
  "/privacy-policy",
  "/terms",
  "/disclaimer",
  "/acceptable-use",
  "/about",
  "/status",
  "/refund-policy",
  "/cookie-policy",
  "/accessibility",
  "/licences",
  "/subprocessors",
  "/faq",
  "/dhl-vs-forwarder",
  "/customs-duties",
  "/pricing",
  "/calculator",
  "/shoppre-alternative",
  "/shopindiase-alternative",
  "/shop-from-india",
  "/inspection",
  "/how-it-works",
  "/fees",
  "/ship-from-india-to-uk",
  "/ship-from-india-to-uae",
  "/ship-from-india-to-singapore",
  "/ship-from-india-to-germany",
  "/ship-from-india-to-usa",
  "/ship-from-india-to-canada",
];

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  targets: unknown[];
}

async function axeViolations(page: Page): Promise<AxeViolation[]> {
  await page.addScriptTag({ content: axeSource });

  return page.evaluate(async (): Promise<AxeViolation[]> => {
    const axe = (
      window as unknown as {
        axe: {
          run: (context: Document) => Promise<{
            violations: Array<{
              id: string;
              impact: string | null;
              help: string;
              nodes: Array<{ target: unknown }>;
            }>;
          }>;
        };
      }
    ).axe;

    const results = await axe.run(document);

    return results.violations
      .filter(
        (violation) =>
          violation.impact === "serious" || violation.impact === "critical"
      )
      .map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        targets: violation.nodes.map((node) => node.target),
      }));
  });
}

for (const route of PUBLIC_PAGES) {
  test(`has no serious accessibility violations on ${route}`, async ({
    page,
  }) => {
    await page.goto(route, { waitUntil: "domcontentloaded" });

    expect(await axeViolations(page)).toEqual([]);
  });
}

/*
 * axe does not check placeholder text contrast. A 50% transparent placeholder
 * on /login passed axe but looked dim to the eye, so this reads the computed
 * ::placeholder color and input background (compositing alpha layers) and
 * asserts WCAG AA 4.5:1 directly.
 */
test("login input placeholders meet 4.5:1 contrast", async ({ page }) => {
  await page.goto("/login", { waitUntil: "domcontentloaded" });

  const inputs = page.locator("input.login__input");
  await expect(inputs).toHaveCount(2);

  const ratios = await inputs.evaluateAll((fields) => {
    interface RGBA {
      r: number;
      g: number;
      b: number;
      a: number;
    }

    const parse = (value: string): RGBA => {
      const nums = value.match(/[\d.]+/g)?.map(Number) ?? [];
      return {
        r: nums[0] ?? 0,
        g: nums[1] ?? 0,
        b: nums[2] ?? 0,
        a: nums[3] ?? 1,
      };
    };

    const over = (top: RGBA, bottom: RGBA): RGBA => ({
      ...top,
      r: top.r * top.a + bottom.r * (1 - top.a),
      g: top.g * top.a + bottom.g * (1 - top.a),
      b: top.b * top.a + bottom.b * (1 - top.a),
      a: 1,
    });

    const effectiveBackground = (el: Element): RGBA => {
      const layers: RGBA[] = [];
      for (let node: Element | null = el; node; node = node.parentElement) {
        const color = parse(getComputedStyle(node).backgroundColor);
        if (color.a > 0) {
          layers.push(color);
          if (color.a === 1) break;
        }
      }
      // The page always has an opaque background; white only breaks the
      // loop when an element is detached from one.
      let base: RGBA = { r: 255, g: 255, b: 255, a: 1 };
      for (const layer of layers.reverse()) base = over(layer, base);
      return base;
    };

    const luminance = ({ r, g, b }: RGBA): number => {
      const [rl, gl, bl] = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
    };

    return fields.map((field) => {
      const placeholder = getComputedStyle(field, "::placeholder");
      const background = effectiveBackground(field);
      const placeholderColor = parse(placeholder.color);
      placeholderColor.a *= Number(placeholder.opacity || "1");
      const foreground = over(placeholderColor, background);
      const l1 = luminance(foreground);
      const l2 = luminance(background);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    });
  });

  for (const ratio of ratios) {
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  }
});

/**
 * Clicks a button only after React has attached to it. A click on the
 * prerendered HTML before hydration is silently ignored, which made the test
 * flaky under parallel load.
 */
async function clickAfterHydration(page: Page, name: string) {
  await page.waitForFunction((label) => {
    const button = [...document.querySelectorAll("button")].find((el) =>
      el.textContent?.includes(label)
    );
    return (
      !!button &&
      Object.keys(button).some((key) => key.startsWith("__reactFiber$"))
    );
  }, name);

  await page.getByRole("button", { name }).click();
}

/*
 * The sign-up state of /login has its own contrast-sensitive pieces: the
 * consent row with its policy links, and the inline error notice. Neither is
 * visible on the default sign-in state that PUBLIC_PAGES covers, so they are
 * checked here at desktop and mobile widths.
 */
const SIGNUP_VIEWPORTS = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];

for (const { name, width, height } of SIGNUP_VIEWPORTS) {
  test.describe(`sign-up form on /login (${name})`, () => {
    test.use({ viewport: { width, height } });

    test("has no serious accessibility violations", async ({ page }) => {
      // Record consent before load so the fixed cookie banner cannot cover the
      // card or intercept clicks. Reuses the app's key and version so a consent
      // format change surfaces here instead of silently skipping the test.
      await page.addInitScript(
        ({ key, version }) => {
          window.localStorage.setItem(
            key,
            JSON.stringify({
              choice: "accepted",
              version,
              decidedAt: new Date().toISOString(),
            })
          );
        },
        { key: CONSENT_STORAGE_KEY, version: CONSENT_VERSION }
      );

      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await clickAfterHydration(page, "Sign up");

      const consentRow = page.locator(".login__consent");
      await expect(consentRow).toBeVisible();
      await expect(consentRow).toContainText("I am 18 or older");
      await expect(consentRow.getByRole("link")).toHaveText([
        "Terms of Service",
        "Privacy Policy",
        "Refund Policy",
      ]);

      // Browser validation would block submit before the app runs its own
      // consent check. Skip native validation so the real error path shows;
      // it returns before any network request.
      await page.locator("form.login__email-form").evaluate((form) => {
        (form as HTMLFormElement).noValidate = true;
      });
      await page.getByRole("button", { name: "Create account" }).click();

      const errorNotice = page.locator("#login-error");
      await expect(errorNotice).toBeVisible();
      await expect(errorNotice).toContainText(
        "Confirm you are 18 or older and accept the Terms"
      );

      expect(await axeViolations(page)).toEqual([]);
    });
  });
}
