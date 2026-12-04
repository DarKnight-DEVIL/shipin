import type { Metadata } from "next";
import Link from "next/link";

import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/shop-from-india") },
  robots: INDEX_ROBOTS,
  title: "How to Order From Indian Stores That Don't Ship Abroad",
  description:
    "Amazon India, Flipkart, Myntra, Meesho — most Indian marketplaces deliver within India only, and many decline foreign cards. How to order from them anyway, and get it shipped to your door.",
};

export default function ShopFromIndiaPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/shop-from-india",
            name: "How to Order From Indian Stores That Don't Ship Abroad",
            description:
              "Why most Indian marketplaces don't deliver internationally, and the practical ways to buy from them and ship the order to your door.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            {
              name: "Ordering From Indian Stores",
              path: "/shop-from-india",
            },
          ]),
        ]}
      />
      <LegalDocument
        title="How to Order From Indian Stores That Don't Ship Abroad"
        updated="December 4, 2026"
      >
        <section id="summary" className="mb-12">
          <h2>1. In short</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              Most Indian marketplaces — Amazon.in, Flipkart, Myntra, Meesho,
              Ajio — deliver within India only, and several decline non-Indian
              payment methods at checkout.
            </li>
            <li>
              The workarounds are a friend in India, a freight forwarder&rsquo;s
              Indian address, or a service that buys on your behalf.
            </li>
            <li>
              ShipIN does the buying: you send product links, we purchase,
              inspect at the Mumbai hub, consolidate, and quote the whole order
              before you approve anything.
            </li>
          </ul>
        </section>

        <section id="why-blocked" className="mb-12">
          <h2>2. Why Indian stores don&rsquo;t ship to you</h2>
          <p>
            Three separate walls, and it helps to know which one you are
            hitting:
          </p>
          <ul className="list-disc list-inside space-y-2">
            <li>
              <strong>Delivery.</strong> Most Indian marketplaces and the
              sellers on them ship to Indian PIN codes only. International
              delivery is either not offered or is a niche service with thin
              coverage.
            </li>
            <li>
              <strong>Payment.</strong> Indian checkout flows are built around
              Indian cards, UPI and netbanking. Foreign cards are frequently
              declined — sometimes silently, after you have filled the whole
              form.
            </li>
            <li>
              <strong>Accounts and prices.</strong> Some prices, app-only deals
              and seller listings behave differently for Indian accounts, and
              returns are designed around Indian addresses.
            </li>
          </ul>
        </section>

        <section id="workarounds" className="mb-12">
          <h2>3. The three workarounds, honestly compared</h2>
          <h3>3.1 A relative or friend in India</h3>
          <p>
            The classic. It works, and for one small parcel it is free. What it
            costs is favours: someone else&rsquo;s time to receive, check and
            re-ship your orders, their address on the seller&rsquo;s records,
            and no photographs of what actually arrived. If the item is wrong,
            the argument happens over chat.
          </p>
          <h3>3.2 A forwarder&rsquo;s Indian address</h3>
          <p>
            You register, get an Indian warehouse address, and ship your orders
            there yourself. You still pay the Indian store directly — which
            means you still need an Indian payment method that works — and you
            manage every order into the warehouse yourself. What you gain is
            consolidation: several orders become one international shipment.
          </p>
          <h3>3.3 A service that buys for you</h3>
          <p>
            You send product links; the service places the orders, pays the
            Indian seller in INR, receives everything at its own hub, and ships
            you the consolidated parcel. This is the only workaround that
            removes the payment wall as well as the delivery wall, and the only
            one where someone other than you is looking at the items before they
            fly.
          </p>
        </section>

        <section id="how-shipin" className="mb-12">
          <h2>4. How it works on ShipIN</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              <strong>Send the links.</strong> Anything sold by an Indian
              retailer that can be legally exported — including sellers who
              won&rsquo;t ship domestically; we arrange pickup from their store.
            </li>
            <li>
              <strong>We buy.</strong> ShipIN settles with the seller in INR —
              the foreign-card wall simply does not apply.
            </li>
            <li>
              <strong>Inspect and photograph.</strong> Every arriving parcel is
              opened, checked against your order and photographed at the Mumbai
              hub before anything else happens. Wrong size, damage or a
              counterfeit is caught while it can still go back to the seller.
            </li>
            <li>
              <strong>Consolidate and quote.</strong> Orders from different
              stores that arrive inside the free storage window ship as one
              manifest. The quote shows product, freight, service fee and
              duties, itemised, in your currency — you approve once.
            </li>
          </ul>
          <p>
            There is no subscription and no membership tier. See{" "}
            <Link
              href="/dhl-vs-forwarder"
              className="underline underline-offset-2"
            >
              DHL, India Post or a Forwarder
            </Link>{" "}
            for when a forwarder is not the right tool, and{" "}
            <Link
              href="/customs-duties"
              className="underline underline-offset-2"
            >
              Customs &amp; Duties
            </Link>{" "}
            for how the duty side is quoted and paid.
          </p>
        </section>

        <section id="faq" className="mb-12">
          <h2>5. Questions we actually get</h2>
          <h3>Can you order from any Indian website?</h3>
          <p>
            Any Indian retailer whose items can be legally exported. If a seller
            will not ship domestically, we arrange pickup from their store.
            Restricted and prohibited items are declined.
          </p>
          <h3>Do I need an Indian card or an Indian account?</h3>
          <p>
            No. That is the point of the buying service — ShipIN pays the seller
            in INR and you settle with us in your billing currency, once,
            against the itemised quote.
          </p>
          <h3>Can I combine orders from different stores?</h3>
          <p>
            Yes. Orders that reach the hub inside the free storage window ship
            as one manifest — several stores, one parcel, one international base
            charge.
          </p>
          <h3>What if the item that arrives is wrong?</h3>
          <p>
            Nothing leaves the hub without a photo set. If an item is wrong or
            damaged on arrival, we hold the shipment, send you the images, and
            replace or refund it before dispatch.
          </p>
        </section>

        <section id="next" className="mb-12">
          <h2>6. Next steps</h2>
          <p>
            Send the product links and the destination address from the{" "}
            <Link href="/" className="underline underline-offset-2">
              homepage
            </Link>
            . A quote usually comes back within one business day, and inspection
            happens the day your parcel reaches the hub.
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
