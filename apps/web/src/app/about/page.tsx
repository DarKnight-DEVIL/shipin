import type { Metadata } from "next";
import Link from "next/link";

import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import { siteConfig } from "@/config/site";
import { aboutPageSchema, breadcrumbSchema } from "@/lib/seo/structuredData";

/**
 * About / trust page.
 *
 * Written for E-E-A-T (experience, expertise, authoritativeness, trust):
 * identifies the business, its registered address and hub, states how the
 * time-sensitive facts on the site are dated, sourced and corrected, and links
 * to the policy and transparency pages a reader can check us against.
 */

const DESCRIPTION =
  "Who runs ShipIN, where the business is registered, how the Mumbai hub inspects and consolidates parcels, and how we date, source and correct the facts published on this site.";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/about") },
  robots: INDEX_ROBOTS,
  title: "About ShipIN: Who We Are and How We Keep Our Facts Accurate",
  description: DESCRIPTION,
};

export default function AboutPage() {
  return (
    <>
      <JsonLd
        data={[
          aboutPageSchema({
            path: "/about",
            name: "About ShipIN",
            description: DESCRIPTION,
            dateModified: "2026-12-28",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "About", path: "/about" },
          ]),
        ]}
      />
      <LegalDocument title="About ShipIN" updated="December 28, 2026">
        <section id="summary" className="mb-12">
          <h2>1. In short</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              ShipIN is an international shopping and parcel-forwarding service
              for people outside India who want to buy from Indian stores.
            </li>
            <li>
              Registered in Visakhapatnam, Andhra Pradesh, India, with a
              consolidation hub in Mumbai where every parcel is inspected,
              photographed and packed.
            </li>
            <li>
              You send product links, approve one itemised quote, and we buy,
              inspect, consolidate and ship DDP with duties quoted before
              dispatch.
            </li>
            <li>
              There is no subscription. The service fee is free up to $10, $5 up
              to $30, then 10% of the product value with a $10 minimum - see{" "}
              <Link href="/pricing" className="underline underline-offset-2">
                pricing
              </Link>
              .
            </li>
          </ul>
        </section>

        <section id="who-we-are" className="mb-12">
          <h2>2. Who we are and where we operate</h2>
          <p>
            ShipIN is the trading name used on this site for our shopping and
            forwarding service. Our registered contact address is in
            Visakhapatnam, Andhra Pradesh, India. Parcels are received,
            inspected and consolidated at our hub in Mumbai before they are
            forwarded internationally.
          </p>
          <address className="not-italic leading-relaxed">
            <strong>ShipIN</strong>
            <br />
            Visakhapatnam, Andhra Pradesh
            <br />
            India
            <br />
            Email:{" "}
            <a
              href={`mailto:${siteConfig.contact.email}`}
              className="underline underline-offset-2"
            >
              {siteConfig.contact.email}
            </a>
            <br />
            Phone:{" "}
            <a
              href="tel:+919356609154"
              className="underline underline-offset-2"
            >
              {siteConfig.contact.phone}
            </a>
          </address>
        </section>

        <section id="what-we-do" className="mb-12">
          <h2>3. What we do</h2>
          <p>
            Most Indian retailers either do not ship internationally or decline
            foreign payment cards. ShipIN removes those two walls: we buy from
            the seller in INR on your behalf, inspect and photograph the parcel
            at the Mumbai hub, consolidate orders from multiple stores into one
            shipment, and forward it on a published lane with duties quoted
            before dispatch.
          </p>
          <p>
            Published lanes currently cover the UK, UAE, Singapore, Germany, the
            USA and Canada. Each lane has its own transit window and dispatch
            cut-off - see{" "}
            <Link href="/how-it-works" className="underline underline-offset-2">
              how it works
            </Link>{" "}
            or the individual{" "}
            <Link
              href="/ship-from-india-to-uk"
              className="underline underline-offset-2"
            >
              corridor pages
            </Link>
            .
          </p>
        </section>

        <section id="accuracy" className="mb-12">
          <h2>4. How we keep the facts on this site accurate</h2>
          <p>
            Forwarding and customs rules change often, and a wrong number costs
            a customer money. The site follows a small set of editorial rules:
          </p>
          <ul className="list-disc list-inside space-y-2">
            <li>
              <strong>Dates on time-sensitive pages.</strong> Corridor pages
              show the date their transit and cut-off schedules were last set;
              comparison pages show the date competitor facts were checked;
              policy and guide pages show their last updated date.
            </li>
            <li>
              <strong>Competitor claims are sourced.</strong> Where we compare
              ShipIN with another service, the comparison names where the
              competitor&apos;s facts came from and says where the other service
              is the better fit - see the{" "}
              <Link
                href="/shoppre-alternative"
                className="underline underline-offset-2"
              >
                ShoppRe
              </Link>{" "}
              and{" "}
              <Link
                href="/shopindiase-alternative"
                className="underline underline-offset-2"
              >
                ShopIndiaSe
              </Link>{" "}
              comparisons.
            </li>
            <li>
              <strong>Duty rules name their authority.</strong> The{" "}
              <Link
                href="/customs-duties"
                className="underline underline-offset-2"
              >
                customs &amp; duties guide
              </Link>{" "}
              cites the source of the 2025 US rule changes and India Post&apos;s
              DDP model, and warns that rates must be confirmed at booking.
            </li>
            <li>
              <strong>Prices come from the checkout rules.</strong> The fee
              bands shown on the pricing page and calculator are derived from
              the same values the checkout charges, so marketing copy cannot
              drift from what you are invoiced.
            </li>
            <li>
              <strong>Corrections are welcome.</strong> If you spot an error,
              email{" "}
              <a
                href={`mailto:${siteConfig.contact.email}`}
                className="underline underline-offset-2"
              >
                {siteConfig.contact.email}
              </a>{" "}
              and we will fix it and update the page date.
            </li>
          </ul>
        </section>

        <section id="trust" className="mb-12">
          <h2>5. What we do not do</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>There is no subscription and nothing auto-renews.</li>
            <li>
              We do not under-declare customs values; parcels are declared at
              what was actually paid.
            </li>
            <li>
              We do not ship restricted or prohibited items - see the{" "}
              <Link
                href="/acceptable-use"
                className="underline underline-offset-2"
              >
                Acceptable Use Policy
              </Link>
              .
            </li>
            <li>
              We do not use advertising or tracking cookies - see the{" "}
              <Link
                href="/cookie-policy"
                className="underline underline-offset-2"
              >
                Cookie Policy
              </Link>
              .
            </li>
          </ul>
        </section>

        <section id="verify" className="mb-12">
          <h2>6. Where you can check us</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              <Link href="/status" className="underline underline-offset-2">
                Service status
              </Link>{" "}
              - the live operating state of the site and its dependencies.
            </li>
            <li>
              <Link
                href="/subprocessors"
                className="underline underline-offset-2"
              >
                Subprocessors
              </Link>{" "}
              - who receives data and under which terms.
            </li>
            <li>
              <Link
                href="/privacy-policy"
                className="underline underline-offset-2"
              >
                Privacy Policy
              </Link>{" "}
              and{" "}
              <Link href="/terms" className="underline underline-offset-2">
                Terms of Service
              </Link>{" "}
              - how data and orders are handled.
            </li>
            <li>
              <Link href="/licences" className="underline underline-offset-2">
                Licences
              </Link>{" "}
              and{" "}
              <Link
                href="/accessibility"
                className="underline underline-offset-2"
              >
                Accessibility
              </Link>{" "}
              - fonts, icons, images and our WCAG 2.2 AA target.
            </li>
          </ul>
        </section>
      </LegalDocument>
    </>
  );
}
