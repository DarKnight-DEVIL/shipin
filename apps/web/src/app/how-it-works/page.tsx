import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";

import { HOW_IT_WORKS_FAQS, HOW_TO_STEPS } from "@/config/faqs";

import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import {
  breadcrumbSchema,
  faqPageSchema,
  howToSchema,
  webPageSchema,
} from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/how-it-works") },
  robots: INDEX_ROBOTS,
  title: "How ShipIN Works: From Product Link to Your Doorstep",
  description:
    "The full ShipIN flow: send product links, approve an itemised quote, we buy and inspect at the Mumbai hub, consolidate, ship DDP and track to your door.",
};

export default function HowItWorksPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/how-it-works",
            name: "How ShipIN Works",
            description:
              "Every step from sending a product link to delivery: quoting, buying, inspection, consolidation, duties and tracking.",
            dateModified: "2026-12-04",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "How it works", path: "/how-it-works" },
          ]),
          howToSchema({
            path: "/how-it-works",
            name: "How ShipIN Works: From Product Link to Your Doorstep",
            description:
              "The eight steps from sending product links to tracked delivery, with inspection and consolidation at the Mumbai hub and duties quoted before dispatch.",
            steps: HOW_TO_STEPS,
          }),
          faqPageSchema("/how-it-works", HOW_IT_WORKS_FAQS),
        ]}
      />
      <LegalDocument
        title="How ShipIN Works: From Product Link to Your Doorstep"
        updated="December 4, 2026"
      >
        <section id="summary" className="mb-12">
          <h2>1. In short</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              You send product links and a destination address - no account
              needed for a quote.
            </li>
            <li>
              You approve one itemised quote: product, freight, service fee and
              duties, in your currency.
            </li>
            <li>
              We buy, receive, inspect and photograph everything at the Mumbai
              hub, then consolidate and ship DDP.
            </li>
            <li>
              Published lane transit is 3 to 10 days door to door; the tracking
              page shows every checkpoint on the way.
            </li>
          </ul>
        </section>

        <section id="steps" className="mb-12">
          <h2>2. The eight steps</h2>

          <h3>Step 1 - Send the links</h3>
          <p>
            Paste the product URLs from any Indian store, plus your delivery
            address. If a seller will not ship domestically, we arrange pickup
            from their store. Restricted or prohibited items are declined at
            this stage, before any money moves.
          </p>

          <h3>Step 2 - Approve the quote</h3>
          <p>
            A quote usually comes back within one business day. It shows product
            cost, freight, service fee and import duties as separate lines, in
            your billing currency. You approve once - that is the only payment
            decision you make. Nothing is bought until you do.
          </p>

          <h3>Step 3 - We buy</h3>
          <p>
            ShipIN purchases the items and settles with each seller in INR.
            Foreign-card declines and India-only checkout flows do not apply -
            that wall is ours to deal with, not yours.
          </p>

          <h3>Step 4 - Receive and inspect at the Mumbai hub</h3>
          <p>
            Every parcel is opened, checked against your order and photographed
            the day it reaches the hub. Standard inspection is included; a
            detailed inspection with extra photos and accessory verification is
            available as a paid option. What arrived wrong or damaged is caught
            here, while it can still go back to the seller.
          </p>

          <h3>Step 5 - Consolidate</h3>
          <p>
            Orders from different stores that arrive inside the free storage
            window are combined into one box - one manifest, one international
            base charge. This is where consolidation savings come from: four
            international shipments become one.
          </p>

          <h3>Step 6 - Approve the international leg</h3>
          <p>
            You choose how the parcel leaves the hub: <strong>auto ship</strong>{" "}
            (dispatch immediately after processing),
            <strong> wait for approval</strong> (you see the photos and say go -
            the default for a first order), or <strong>hold</strong> (we store
            it until you ask). The storage window follows that choice: 3 days on
            auto, 7 on approval, 14 on hold.
          </p>

          <h3>Step 7 - Ship DDP and clear customs</h3>
          <p>
            We file the export documents from India. Import duties were already
            in the quote you approved, and DDP delivery is available on every
            corridor - nothing is collected from you on delivery. If you use
            your own broker, DDU is the option at checkout.
          </p>

          <h3>Step 8 - Track to your door</h3>
          <p>
            The tracking page shows the four checkpoints - dispatched, in
            transit, customs, delivered - with timestamps, so a customs hold is
            visible rather than a silence. Published lane transit is 3 to 10
            days door to door per the corridor table; customs holds add time on
            top.
          </p>
        </section>

        <section id="where-it-fits" className="mb-12">
          <h2>3. Where the details live</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              <Link
                href="/shop-from-india"
                className="underline underline-offset-2"
              >
                Ordering from Indian stores
              </Link>{" "}
              - the walls (delivery, payment, accounts) and how buying-on-your-
              behalf removes them.
            </li>
            <li>
              <Link href="/inspection" className="underline underline-offset-2">
                Inside the Mumbai hub
              </Link>{" "}
              - what the inspection, photography and measurement steps actually
              check.
            </li>
            <li>
              <Link href="/fees" className="underline underline-offset-2">
                Every fee, itemised
              </Link>{" "}
              - the exact service-fee bands, inspection options and storage
              terms.
            </li>
            <li>
              <Link
                href="/customs-duties"
                className="underline underline-offset-2"
              >
                Customs &amp; duties
              </Link>{" "}
              - the 2025 rule changes and how the duty line is quoted and paid.
            </li>
            <li>
              <Link
                href="/dhl-vs-forwarder"
                className="underline underline-offset-2"
              >
                DHL, India Post or a forwarder
              </Link>{" "}
              - when a forwarder is not the right tool at all.
            </li>
          </ul>
        </section>

        <section id="faq" className="mb-12">
          <h2>4. Questions we actually get</h2>
          {HOW_IT_WORKS_FAQS.map((faq) => (
            <Fragment key={faq.question}>
              <h3>{faq.question}</h3>
              <p>{faq.answer}</p>
            </Fragment>
          ))}
        </section>

        <section id="next" className="mb-12">
          <h2>5. Start</h2>
          <p>
            Send your first links from the{" "}
            <Link href="/" className="underline underline-offset-2">
              homepage
            </Link>{" "}
            - no account is needed for a quote, and the average reply is one
            business day.
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
