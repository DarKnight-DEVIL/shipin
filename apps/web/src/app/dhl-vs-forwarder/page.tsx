import type { Metadata } from "next";
import Link from "next/link";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/dhl-vs-forwarder") },
  robots: INDEX_ROBOTS,
  title: "DHL, India Post or a Forwarder: Shipping From India to the USA",
  description:
    "Three ways to ship a parcel from India to the USA — express courier, India Post's duty-paid model, and a forwarder — with the honest trade-offs of each, including when a forwarder is not the answer.",
};

export default function DhlVsForwarderPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/dhl-vs-forwarder",
            name: "DHL, India Post or a Forwarder: Shipping From India to the USA",
            description:
              "An honest comparison of express couriers, India Post and package forwarders for shipping from India to the USA, and when each is the right choice.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            {
              name: "DHL, India Post or a Forwarder",
              path: "/dhl-vs-forwarder",
            },
          ]),
        ]}
      />
      <LegalDocument
        title="DHL, India Post or a Forwarder: Shipping From India to the USA"
        updated="December 4, 2026"
      >
        <section id="summary" className="mb-12">
          <h2>1. In short</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              One urgent parcel someone in India already holds? Book DHL or
              FedEx directly from India.
            </li>
            <li>
              A low-cost parcel when speed does not matter? India Post&rsquo;s
              duty-paid model works, with real restrictions since 2025.
            </li>
            <li>
              Orders from Indian websites — or several parcels that need to
              become one box? A forwarder. That is what ShipIN does.
            </li>
            <li>
              Since August 2025 there is no duty-free allowance for parcels
              entering the USA from India — duty is paid either way. The
              question is who pays it, when, and at what rate.
            </li>
          </ul>
        </section>

        <section id="three-options" className="mb-12">
          <h2>2. The three options side by side</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b">
                  <th className="py-2 pr-4 font-semibold"> </th>
                  <th className="py-2 pr-4 font-semibold">
                    Express courier (DHL, FedEx)
                  </th>
                  <th className="py-2 pr-4 font-semibold">
                    India Post (duty-paid)
                  </th>
                  <th className="py-2 font-semibold">A forwarder (ShipIN)</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                <tr>
                  <td className="py-2 pr-4 font-medium">Best for</td>
                  <td className="py-2 pr-4">
                    One urgent parcel someone in India already has
                  </td>
                  <td className="py-2 pr-4">
                    A parcel someone in India already has, when price beats
                    speed
                  </td>
                  <td className="py-2">
                    Orders from Indian websites, and several parcels combined
                    into one
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-medium">Who books it</td>
                  <td className="py-2 pr-4">
                    The sender in India, at a counter or online
                  </td>
                  <td className="py-2 pr-4">
                    The sender in India, at a post office or online
                  </td>
                  <td className="py-2">
                    You, from abroad — or ShipIN buys on your behalf
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-medium">
                    Several orders, one box
                  </td>
                  <td className="py-2 pr-4">
                    Only if someone in India collects and repacks them
                  </td>
                  <td className="py-2 pr-4">No</td>
                  <td className="py-2">Yes — consolidation is the point</td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-medium">
                    Seeing what is inside
                  </td>
                  <td className="py-2 pr-4">Only the sender sees it</td>
                  <td className="py-2 pr-4">Only the sender sees it</td>
                  <td className="py-2">
                    Every parcel is opened, inspected and photographed at the
                    hub
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-medium">
                    Duty on arrival in the USA
                  </td>
                  <td className="py-2 pr-4">
                    Courier tariff, paid by the receiver unless sent duty paid
                  </td>
                  <td className="py-2 pr-4">
                    Flat 50% of declared value, prepaid in India at booking
                  </td>
                  <td className="py-2">
                    Quoted and itemised before you approve; DDP on all corridors
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section id="courier" className="mb-12">
          <h2>3. When an express courier is the right choice</h2>
          <p>
            A family member in India has a box ready today and it has to arrive
            fast. The sender books DHL or FedEx from India, pays the
            courier&rsquo;s retail rate, and the parcel moves door to door on
            the fastest schedule. For one parcel, that is the simplest path.
          </p>
          <p>
            It stops being simple when the things you want are scattered across
            several Indian websites. Each order becomes its own international
            shipment with its own base charge, and nobody has opened the boxes
            before they fly. If what arrives is wrong or damaged, you find out
            at your door, on the other side of the planet.
          </p>
        </section>

        <section id="india-post" className="mb-12">
          <h2>4. When India Post is the right choice</h2>
          <p>
            India Post is the usual answer for a family sending a parcel when
            cost matters more than speed. Since 15 October 2025 it runs a{" "}
            <strong>Delivery Duty Paid</strong> model for the USA: all duties
            are collected upfront in India at booking and remitted to US Customs
            through approved partners, so the receiver is not hit with a
            surprise bill.
          </p>
          <p>
            The restrictions are real, though. Postal shipments from India to
            the USA currently attract a flat 50% duty on the declared value
            under the US tariff order, gift allowances are narrow, and the rules
            have changed more than once — check the current position at the post
            office before you book. There is also no inspection and no
            consolidation: what the sender hands over is what flies.
          </p>
        </section>

        <section id="forwarder" className="mb-12">
          <h2>5. When a forwarder is the right choice</h2>
          <p>
            Most Indian websites still do not ship abroad, reject foreign cards,
            or charge India-only prices that change at checkout. A forwarder
            solves this by receiving your orders at an Indian warehouse and
            shipping them to you as one consolidated parcel.
          </p>
          <p>
            What separates forwarders is what happens at the warehouse. At the
            ShipIN hub in Mumbai, every arriving parcel is opened, inspected
            against your order and photographed before anything is bought or
            shipped — so a wrong size, a damaged item or a counterfeit is caught
            while it can still be returned to the seller, not after it has
            crossed an ocean. Orders across several stores are consolidated into
            one box, which is where the real freight savings come from: one
            international base charge instead of four.
          </p>
          <p>
            The quote comes before anything is bought: product, freight, service
            fee and duties, itemised line by line, and you approve once. There
            is no subscription and no storage-fee ladder.
          </p>
        </section>

        <section id="when-not" className="mb-12">
          <h2>6. When ShipIN is not the answer</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              One urgent parcel someone in India already holds — book DHL or
              FedEx directly. Adding a forwarder between adds days you do not
              have.
            </li>
            <li>
              Documents that must be signed and original — courier them
              directly.
            </li>
            <li>
              Restricted or prohibited items — no forwarder can legally move
              them, and we will decline the request.
            </li>
          </ul>
        </section>

        <section id="how-shipin" className="mb-12">
          <h2>7. How ShipIN fits in</h2>
          <p>
            You send product links; ShipIN buys, receives, inspects and
            photographs everything at the Mumbai hub, consolidates what you
            have, and quotes the whole order — product, freight, service fee and
            duties — before you approve anything. Published lane transit is 3 to
            10 days door to door (customs holds add time on top), DDP delivery
            is available on every corridor, and a quote usually comes back
            within one business day.
          </p>
          <p>
            Start at the{" "}
            <Link href="/" className="underline underline-offset-2">
              homepage
            </Link>{" "}
            to see the corridors and pricing rules, or{" "}
            <Link href="/track" className="underline underline-offset-2">
              track a shipment
            </Link>{" "}
            you already have.
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
