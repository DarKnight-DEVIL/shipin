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

import { expect, test } from "@playwright/test";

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

for (const route of PUBLIC_PAGES) {
  test(`has no serious accessibility violations on ${route}`, async ({
    page,
  }) => {
    await page.goto(route, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ content: axeSource });

    const violations = await page.evaluate(
      async (): Promise<AxeViolation[]> => {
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
      }
    );

    expect(violations).toEqual([]);
  });
}
