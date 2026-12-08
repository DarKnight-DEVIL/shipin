import type { Metadata } from "next";
import Link from "next/link";

import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/inspection") },
  robots: INDEX_ROBOTS,
  title: "What Happens at the Mumbai Hub: Inspection, Photos and Consolidation",
  description:
    "Every parcel arriving at ShipIN's Mumbai hub is opened, inspected against your order, photographed and measured before anything ships. Here is exactly what that means.",
};

export default function InspectionPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/inspection",
            name: "What Happens at the Mumbai Hub",
            description:
              "The inspection, photography, measurement and consolidation process every ShipIN request passes through before it ships.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Inside the Mumbai hub", path: "/inspection" },
          ]),
        ]}
      />
      <LegalDocument
        title="What Happens at the Mumbai Hub"
        updated="December 4, 2026"
      >
        <section id="summary" className="mb-12">
          <h2>1. In short</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              Nothing leaves the hub without a photo set - every request is
              inspected, photographed and measured before it ships.
            </li>
            <li>
              The photos go to you: you see what arrived before you approve the
              international leg.
            </li>
            <li>
              Wrong size, damage or a counterfeit is caught while it can still
              go back to the seller - not after it has crossed an ocean.
            </li>
            <li>
              Consolidation happens here too: several stores&rsquo; orders
              become one box, one manifest, one international charge.
            </li>
          </ul>
        </section>

        <section id="why" className="mb-12">
          <h2>2. Why inspection matters more from India</h2>
          <p>
            When you order from a store that ships to your country, the
            store&rsquo;s own returns process is your safety net - wrong item,
            send it back. When you order across a border through a forwarder,
            that net does not exist: international returns are slow, expensive,
            and sometimes impossible. The only place a problem can still be
            fixed cheaply is before dispatch.
          </p>
          <p>
            That is the whole logic of the hub. The moment a parcel can still be
            handed back to an Indian seller is the moment someone should be
            looking inside it.
          </p>
        </section>

        <section id="checkpoints" className="mb-12">
          <h2>3. The checkpoints, in order</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              <strong>Received.</strong> Your parcel reaches the Mumbai hub and
              is logged against your request the day it arrives.
            </li>
            <li>
              <strong>Inspected.</strong> The box is opened and the contents are
              checked against what you ordered - the item, its condition, and
              anything the seller should have included.
            </li>
            <li>
              <strong>Photographed.</strong> A photo set is taken and attached
              to your request, where you can see it. This is the record that
              decides any dispute with the seller.
            </li>
            <li>
              <strong>Measured.</strong> Actual weight and dimensions are
              recorded, so the freight quote is based on what the parcel really
              is - not on the seller&rsquo;s guess.
            </li>
            <li>
              <strong>Ready for your approval.</strong> If you chose the
              approval flow, the international leg does not start until you have
              seen the photos and said go.
            </li>
          </ul>
        </section>

        <section id="storage" className="mb-12">
          <h2>4. Storage and consolidation</h2>
          <p>
            Orders from different stores arrive at different times, so every
            request has a free storage window at the hub. Orders that arrive
            inside the window are consolidated into one box - one manifest, one
            international base charge instead of one per store. This is where
            the real freight savings come from: the landing page&rsquo;s own
            worked example shows freight dropping 40% after consolidation.
          </p>
          <p>
            The storage clock is visible on your request, and the timer only
            starts under the rules you were quoted - there is no silent meter
            running from day one.
          </p>
        </section>

        <section id="problems" className="mb-12">
          <h2>5. When something is wrong</h2>
          <p>
            If an item arrives wrong, damaged or not at all, the shipment is
            held at the hub and you get the images. Because this happens while
            the parcel is still in India, the seller&rsquo;s own return or
            replacement process is still available - the refund policy spells
            out how claims and refunds work. Nothing is disputed from abroad,
            after the fact, from a photograph you took yourself.
          </p>
        </section>

        <section id="next" className="mb-12">
          <h2>6. Next steps</h2>
          <p>
            The{" "}
            <Link href="/" className="underline underline-offset-2">
              homepage
            </Link>{" "}
            shows the corridors and the four checkpoints end to end;{" "}
            <Link
              href="/shop-from-india"
              className="underline underline-offset-2"
            >
              ordering from Indian stores
            </Link>{" "}
            explains the buying side, and{" "}
            <Link
              href="/customs-duties"
              className="underline underline-offset-2"
            >
              customs &amp; duties
            </Link>{" "}
            covers how the duty line in your quote is set.
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
