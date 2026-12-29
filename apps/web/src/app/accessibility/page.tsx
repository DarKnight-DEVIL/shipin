import type { Metadata } from "next";
import Link from "next/link";

import { siteConfig } from "@/config/site";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";
import LegalDocument from "@/components/legal/LegalDocument";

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
    <>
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
      <LegalDocument
        title="Accessibility"
        updated="6 December 2026"
        updatedLabel="Last reviewed"
      >
        <section id="commitment" className="mkt-section">
          <h2>Our commitment</h2>
          <p>
            ShipIN is a shipping and shopping-forwarding service. If a screen
            reader, a keyboard, a switch device or any other assistive
            technology cannot complete a task on this site - tracking a
            shipment, paying for an order, reading a policy - that is a defect
            in our product, not a limitation of the tool. We treat it as
            something to fix, and we say here what we test so that claim can be
            checked.
          </p>
          <p>
            We aim at{" "}
            <a
              href="https://www.w3.org/TR/WCAG22/"
              rel="noopener noreferrer"
              target="_blank"
            >
              WCAG 2.2 Level AA
            </a>{" "}
            for the public pages and the customer-facing app. We have not
            commissioned a third-party audit, so we do not claim certified
            conformance to it.
          </p>
        </section>

        <section id="what-is-tested" className="mkt-section">
          <h2>What is checked on every change</h2>
          <ul>
            <li>
              An automated accessibility scan (axe-core) runs in continuous
              integration against the landing page, sign-in, shipment tracking,
              and every legal and marketing page. Any serious or critical
              finding - missing labels, insufficient contrast, missing
              landmarks, broken heading order, duplicate ids - fails the build
              rather than being filed for later.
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

        <section id="limitations" className="mkt-section">
          <h2>Known limitations</h2>
          <ul>
            <li>
              The internal admin tooling used by our own staff is not part of
              the automated scan. We improve it as we touch it, but it has not
              been reviewed to the same standard.
            </li>
            <li>
              Third-party embeds outside our control - the PayPal checkout,
              Google sign-in - have their own accessibility commitments. We have
              not audited them and cannot repair them; we can report problems
              raised with us.
            </li>
            <li>
              An automated scan detects roughly a third of real barriers. Manual
              testing with a screen reader is the check it cannot replace, and
              we do not claim it happens on every release yet.
            </li>
          </ul>
        </section>

        <section id="feedback" className="mkt-section">
          <h2>Tell us about a barrier</h2>
          <p>
            Email{" "}
            <a href={`mailto:${siteConfig.contact.email}`}>
              {siteConfig.contact.email}
            </a>{" "}
            with the page, what you were trying to do, and the assistive
            technology you use. You do not need to know the name of the problem.
            We aim to reply within five business days, and we will tell you
            plainly whether we can fix it and when - not that it is being
            &ldquo;looked into&rdquo;.
          </p>
          <p>
            If a barrier blocks a purchase or a refund, say so in the first line
            and we will handle the order directly while the fix ships.
          </p>
        </section>

        <section id="relationship" className="mkt-section">
          <h2>Related pages</h2>
          <p>
            Our <Link href="/privacy-policy">Privacy Policy</Link> covers what
            data this site collects and why, including the analytics and payment
            providers that load when you use checkout.
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
