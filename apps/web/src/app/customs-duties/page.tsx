import type { Metadata } from "next";
import Link from "next/link";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/customs-duties") },
  robots: INDEX_ROBOTS,
  title: "Customs & Duties When Shipping From India: What You Actually Pay",
  description:
    "What changed in 2025 for parcels leaving India - the end of the US duty-free allowance, India Post's duty-paid model, and how duties are quoted and paid on a ShipIN request.",
};

export default function CustomsDutiesPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/customs-duties",
            name: "Customs & Duties When Shipping From India",
            description:
              "The 2025 changes to US import rules for Indian parcels, how India Post's duty-paid model works, and how ShipIN quotes and pays duties on your request.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Customs & Duties", path: "/customs-duties" },
          ]),
        ]}
      />
      <LegalDocument
        title="Customs & Duties When Shipping From India"
        updated="December 4, 2026"
      >
        <section id="summary" className="mb-12">
          <h2>1. In short</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              Since August 2025, there is no duty-free allowance for parcels
              entering the USA from India - every shipment pays duty regardless
              of value.
            </li>
            <li>
              On India Post&rsquo;s US route, duty is a flat 50% of declared
              value, prepaid in India at booking.
            </li>
            <li>
              On a ShipIN request, import duties are quoted before dispatch and
              itemised in the total you approve - DDP on every corridor, or DDU
              with your own broker.
            </li>
            <li>
              Rules in this space have changed repeatedly since 2025; always
              confirm the current position before booking any shipment.
            </li>
          </ul>
        </section>

        <section id="what-changed" className="mb-12">
          <h2>2. What changed in 2025</h2>
          <p>
            For years, parcels entering the USA worth up to $800 cleared
            duty-free under the &ldquo;de minimis&rdquo; allowance. On 30 July
            2025, US Executive Order 14324 withdrew that treatment for postal
            imports. From 29 August 2025, every postal shipment to the USA
            became dutiable no matter its value.
          </p>
          <p>
            India Post suspended US-bound parcels on 22 August 2025 while a
            compliant duty-collection mechanism was built, and resumed all
            categories of US mail on <strong>15 October 2025</strong> under a
            new <strong>Delivery Duty Paid (DDP)</strong> system: duties are
            collected upfront in India at the time of booking and remitted to US
            Customs through approved partners, so nothing is collected from the
            receiver on arrival.
          </p>
        </section>

        <section id="rates" className="mb-12">
          <h2>3. What duty applies on the postal route</h2>
          <p>
            Under the current US tariff order, postal shipments from India
            attract a flat{" "}
            <strong>50% duty on the declared Free On Board (FOB) value</strong>{" "}
            - unlike commercial courier consignments, no additional base or
            product-specific duties are levied on postal items. Narrow gift
            allowances exist. India Post has stated it charges nothing extra for
            the DDP mechanism itself.
          </p>
          <p>
            Two things follow from that rate. First, the declared value is the
            tax base - declarations that understate it are fraud, and they put
            the whole shipment at risk. Second, on high-value items the postal
            route&rsquo;s flat rate can exceed what a quoted, itemised
            commercial shipment costs overall, which is exactly why the quote
            should come before the booking.
          </p>
        </section>

        <section id="shipin" className="mb-12">
          <h2>4. How duties work on a ShipIN request</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              We file the export documents from India and quote the import
              duties <strong>before dispatch</strong> - they appear as their own
              line in the itemised quote, next to product cost, freight and the
              service fee.
            </li>
            <li>
              You approve once, in your billing currency. There is no second
              bill on delivery and no duty collected from your doorstep.
            </li>
            <li>
              <strong>DDP (Delivery Duty Paid)</strong> is available on all
              corridors: the duty you approved is what is paid, and clearance is
              handled before the parcel lands.
            </li>
            <li>
              If you use your own customs broker, choose{" "}
              <strong>DDU (Delivery Duty Unpaid)</strong> at checkout and your
              broker settles the import side directly.
            </li>
          </ul>
          <p>
            Transit estimates exclude customs holds - a clearance delay adds
            days, and the tracking page shows the shipment sitting at
            &ldquo;customs&rdquo; while it happens rather than going quiet.
          </p>
        </section>

        <section id="faq" className="mb-12">
          <h2>5. Questions we actually get</h2>
          <h3>Will I pay duty on every shipment?</h3>
          <p>
            On shipments to the USA, yes - there is no duty-free floor any more.
            Other corridors have their own thresholds and rates, which are part
            of the quote you approve.
          </p>
          <h3>Who pays the duty - me or the sender?</h3>
          <p>
            On a ShipIN request, you do, inside the quote you approve - that is
            what DDP means here. Nothing is collected from you again on
            delivery.
          </p>
          <h3>Can I reduce duty by declaring less?</h3>
          <p>
            No. We declare what was actually paid. An understated declaration
            exposes your shipment to seizure and penalties, and we will not do
            it.
          </p>
          <h3>Where do these rules come from?</h3>
          <p>
            Import duty rates are set by the destination country&rsquo;s customs
            authority; the 2025 US changes came through Executive Order 14324
            and the CBP rules that followed it. India Post&rsquo;s DDP
            resumption was announced by India&rsquo;s Department of Posts. Both
            sides have changed the details more than once - treat any fixed
            number you read (including on this page) as needing confirmation at
            booking time.
          </p>
        </section>

        <section id="next" className="mb-12">
          <h2>6. Next steps</h2>
          <p>
            Send the product links and the destination address; the quote that
            comes back shows every line, duties included, before you approve
            anything. Start at the{" "}
            <Link href="/" className="underline underline-offset-2">
              homepage
            </Link>
            , or compare courier, post and forwarder options in{" "}
            <a
              href="/dhl-vs-forwarder"
              className="underline underline-offset-2"
            >
              DHL, India Post or a Forwarder
            </a>
            .
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
