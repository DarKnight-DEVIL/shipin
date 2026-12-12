import type { Metadata } from "next";
import Link from "next/link";

import { siteConfig } from "@/config/site";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/accessibility") },
  robots: INDEX_ROBOTS,
  title: "Accessibility",
  description:
    "How ShipIN works to keep the site usable with screen readers, keyboards and other assistive technology, what is tested on every change, and how to report a problem.",
};

/**
 * The accessibility statement.
 *
 * It exists for two reasons, and both are practical rather than decorative:
 *
 *   - It is the honest counterpart to the automated gate. `axe` runs over the
 *     public pages on every change and fails on serious/critical findings
 *     (`playwright-test/tests/accessibility.spec.ts`), but an automated scan
 *     proves a fraction of WCAG. This page says what is checked, what is not,
 *     and how a person who hits a barrier reaches someone who will fix it.
 *   - Thousands of US businesses are sued each year under the ADA for sites a
 *     screen reader cannot use, and a documented, dated, honest statement with
 *     a working feedback channel is part of how a company shows good-faith
 *     remediation rather than indifference. It is not a legal shield, and it
 *     does not claim conformance it has not verified.
 *
 * Keep this page current when the testing changes: the dates and the test
 * list are the substance, not the aspiration.
 */
export default function AccessibilityPage() {
  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <JsonLd
        data={[
          webPageSchema({
            path: "/accessibility",
            name: "Accessibility",
            description:
              "ShipIN's accessibility statement: the standard we aim for, what is tested automatically, known limitations and how to report a barrier.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Accessibility", path: "/accessibility" },
          ]),
        ]}
      />
      <header className="bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800">
        <div className="max-w-4xl mx-auto px-4 py-12 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white hover:opacity-80 mb-8"
          >
            <span className="text-2xl font-bold bg-gradient-to-r from-orange-500 to-amber-500 bg-clip-text text-transparent">
              ShipIN
            </span>
          </Link>
          <h1 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white">
            Accessibility
          </h1>
          <p className="mt-4 text-lg text-gray-600 dark:text-gray-300">
            Last reviewed: 6 December 2026
          </p>
        </div>
      </header>

      <article className="max-w-4xl mx-auto px-4 py-12 sm:px-6 lg:px-8">
        <div className="prose prose-lg dark:prose-invert max-w-none">
          <section id="commitment" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              Our commitment
            </h2>
            <p className="mb-4">
              ShipIN is a shipping and shopping-forwarding service. If a screen
              reader, a keyboard, a switch device or any other assistive
              technology cannot complete a task on this site - tracking a
              shipment, paying for an order, reading a policy - that is a defect
              in our product, not a limitation of the tool. We treat it as
              something to fix, and we say here what we test so that claim can
              be checked.
            </p>
            <p className="mb-4">
              We aim at{" "}
              <a
                href="https://www.w3.org/TR/WCAG22/"
                rel="noopener noreferrer"
                target="_blank"
                className="text-orange-600 dark:text-orange-400 underline"
              >
                WCAG 2.2 Level AA
              </a>{" "}
              for the public pages and the customer-facing app. We have not
              commissioned a third-party audit, so we do not claim certified
              conformance to it.
            </p>
          </section>

          <section id="what-is-tested" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              What is checked on every change
            </h2>
            <ul className="mb-4 list-disc pl-6 space-y-2">
              <li>
                An automated accessibility scan (axe-core) runs in continuous
                integration against the landing page, sign-in, shipment
                tracking, and every legal and marketing page. Any serious or
                critical finding - missing labels, insufficient contrast,
                missing landmarks, broken heading order, duplicate ids - fails
                the build rather than being filed for later.
              </li>
              <li>
                The same suite checks the interactive pages for keyboard
                reachability: a visible focus outline on every control, and no
                element that can only be reached with a mouse.
              </li>
              <li>
                Animated content honours the operating system&rsquo;s{" "}
                <em>reduce motion</em> setting, and the site is usable at 200%
                zoom.
              </li>
            </ul>
          </section>

          <section id="limitations" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              Known limitations
            </h2>
            <ul className="mb-4 list-disc pl-6 space-y-2">
              <li>
                The internal admin tooling used by our own staff is not part of
                the automated scan. We improve it as we touch it, but it has not
                been reviewed to the same standard.
              </li>
              <li>
                Third-party embeds outside our control - the PayPal checkout,
                Google sign-in - have their own accessibility commitments. We
                have not audited them and cannot repair them; we can report
                problems raised with us.
              </li>
              <li>
                An automated scan detects roughly a third of real barriers.
                Manual testing with a screen reader is the check it cannot
                replace, and we do not claim it happens on every release yet.
              </li>
            </ul>
          </section>

          <section id="feedback" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              Tell us about a barrier
            </h2>
            <p className="mb-4">
              Email{" "}
              <a
                href={`mailto:${siteConfig.contact.email}`}
                className="text-orange-600 dark:text-orange-400 underline"
              >
                {siteConfig.contact.email}
              </a>{" "}
              with the page, what you were trying to do, and the assistive
              technology you use. You do not need to know the name of the
              problem. We aim to reply within five business days, and we will
              tell you plainly whether we can fix it and when - not that it is
              being &ldquo;looked into&rdquo;.
            </p>
            <p className="mb-4">
              If a barrier blocks a purchase or a refund, say so in the first
              line and we will handle the order directly while the fix ships.
            </p>
          </section>

          <section id="relationship" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              Related pages
            </h2>
            <p className="mb-4">
              Our{" "}
              <Link
                href="/privacy-policy"
                className="text-orange-600 dark:text-orange-400 underline"
              >
                Privacy Policy
              </Link>{" "}
              covers what data this site collects and why, including the
              analytics and payment providers that load when you use checkout.
            </p>
          </section>
        </div>
      </article>
    </main>
  );
}
