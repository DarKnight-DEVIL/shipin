import type { Metadata } from "next";
import Link from "next/link";

import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";
import { PRICING } from "@/config/pricing";
import { formatUsd } from "@/config/serviceBands";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/fees") },
  robots: INDEX_ROBOTS,
  title: "Every Fee, Itemised: What ShipIN Charges",
  description: `The complete fee list: service fee free up to ${formatUsd(
    PRICING.FREE_SERVICE_LIMIT
  )}, inspection options, storage terms and duties - quoted before you approve, with no subscription and no hidden charges.`,
};

function usd(value: number): string {
  return formatUsd(value);
}

export default function FeesPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/fees",
            name: "Every Fee, Itemised",
            description:
              "The complete list of ShipIN fees: service fee bands, inspection options, shipping preferences, storage terms, freight and duties.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Every fee, itemised", path: "/fees" },
          ]),
        ]}
      />
      <LegalDocument title="Every Fee, Itemised" updated="December 4, 2026">
        <section id="summary" className="mb-12">
          <h2>1. In short</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              Service fee: free up to {usd(PRICING.FREE_SERVICE_LIMIT)} of
              product value; {usd(PRICING.FLAT_FEE)} flat up to{" "}
              {usd(PRICING.FLAT_FEE_LIMIT)}; then {PRICING.PERCENTAGE * 100}% of
              the product value.
            </li>
            <li>
              Standard inspection is included. Detailed inspection is{" "}
              {usd(PRICING.inspection.detailed.price)}.
            </li>
            <li>
              Storage: a free window (3–14 days depending on your shipping
              choice), then {usd(3)} per day.
            </li>
            <li>
              Freight and duties are quoted per request, itemised before you
              approve.
            </li>
            <li>
              No subscription, no membership tier, no restocking fee, no
              cancellation penalty.
            </li>
          </ul>
        </section>

        <section id="service-fee" className="mb-12">
          <h2>2. The service fee</h2>
          <p>
            The service fee covers buying on your behalf, receiving, inspection,
            consolidation and dispatch preparation. It scales with what your
            order costs, not with how much we can add to it:
          </p>
          <ul className="list-disc list-inside space-y-2">
            <li>
              Product value up to {usd(PRICING.FREE_SERVICE_LIMIT)}:{" "}
              <strong>no service fee</strong>.
            </li>
            <li>
              Up to {usd(PRICING.FLAT_FEE_LIMIT)}: a flat{" "}
              {usd(PRICING.FLAT_FEE)}.
            </li>
            <li>
              Above that: {PRICING.PERCENTAGE * 100}% of the product value, with
              the fee never falling below {usd(PRICING.MIN_PERCENTAGE_FEE)} once
              the percentage applies.
            </li>
          </ul>
          <p>
            The same bands drive the{" "}
            <Link href="/calculator" className="underline underline-offset-2">
              shipping cost calculator
            </Link>
            , so what you estimate there is what the quote shows.
          </p>
        </section>

        <section id="inspection" className="mb-12">
          <h2>3. Inspection options</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              <strong>{PRICING.inspection.standard.name}</strong> -{" "}
              {PRICING.inspection.standard.priceLabel}. The item is verified and
              checked for visible damage. This is the default, not an upsell.
            </li>
            <li>
              <strong>{PRICING.inspection.detailed.name}</strong> -{" "}
              {usd(PRICING.inspection.detailed.price)}. Multiple photos and
              accessory verification, for orders where the details matter.
            </li>
            <li>
              <strong>{PRICING.inspection.none.name}</strong> - free. The box is
              not opened before shipping. Available if you want it; the
              trade-offs are described in{" "}
              <Link href="/inspection" className="underline underline-offset-2">
                what happens at the Mumbai hub
              </Link>
              .
            </li>
          </ul>
        </section>

        <section id="storage" className="mb-12">
          <h2>4. Storage</h2>
          <p>
            The free window depends on how you want the parcel handled after
            processing, because a parcel that ships automatically does not
            occupy the warehouse the way one you asked us to hold does:
          </p>
          <ul className="list-disc list-inside space-y-2">
            <li>Auto ship: 3 free days.</li>
            <li>Wait for approval: 7 free days.</li>
            <li>Hold package: 14 free days ({usd(5)} for the hold service).</li>
          </ul>
          <p>
            After the free window, storage costs {usd(3)} per day - a flat rate,
            not a ladder that climbs the longer the parcel sits. The clock and
            the rules are visible on your request; the timer only starts under
            the terms you were quoted.
          </p>
        </section>

        <section id="freight-duties" className="mb-12">
          <h2>5. Freight and duties</h2>
          <p>
            These two are quoted per request rather than published as a table,
            because both depend on the lane and the parcel: freight is priced
            per published corridor (actual weight and dimensions, measured at
            the hub - not the seller&rsquo;s guess), and duties depend on the
            destination country&rsquo;s rules. Both appear as their own lines in
            the quote, before you approve anything. See{" "}
            <Link
              href="/customs-duties"
              className="underline underline-offset-2"
            >
              customs &amp; duties
            </Link>{" "}
            for how the 2025 rule changes affect shipments to the USA.
          </p>
        </section>

        <section id="not-charged" className="mb-12">
          <h2>6. What we do not charge</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>No subscription and no membership tier.</li>
            <li>
              No restocking fee and no cancellation penalty - see the{" "}
              <Link
                href="/refund-policy"
                className="underline underline-offset-2"
              >
                refund policy
              </Link>
              .
            </li>
            <li>No fee to open a claim.</li>
            <li>
              No charge for the quote itself, and no account needed to ask for
              one.
            </li>
            <li>
              No surprise at the door: on DDP corridors the duty you approved is
              the duty that is paid.
            </li>
          </ul>
        </section>

        <section id="next" className="mb-12">
          <h2>7. Estimate before you send</h2>
          <p>
            The{" "}
            <Link href="/calculator" className="underline underline-offset-2">
              shipping cost calculator
            </Link>{" "}
            uses these exact bands, and{" "}
            <Link href="/how-it-works" className="underline underline-offset-2">
              how it works
            </Link>{" "}
            walks the full flow from product link to doorstep.
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
