import type { Metadata } from "next";
import Link from "next/link";

import FaqBlock from "@/components/marketing/FaqBlock";
import MarketingShell from "@/components/marketing/MarketingShell";
import JsonLd from "@/components/seo/JsonLd";
import { PRICING_FAQS } from "@/config/faqs";
import { PRICING } from "@/config/pricing";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import { formatUsd, SERVICE_BANDS } from "@/config/serviceBands";
import {
  getStorageParams,
  STORAGE_DAILY_FINE_USD,
} from "@/features/requests/services/warehousePolicy";
import {
  breadcrumbSchema,
  faqPageSchema,
  webPageSchema,
} from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/pricing") },
  robots: INDEX_ROBOTS,
  title: "Pricing: What ShipIN Charges on a Purchase From India",
  description: `ShipIN's service fee bands, inspection tiers and storage terms, with no subscription. Free up to ${formatUsd(
    PRICING.FREE_SERVICE_LIMIT
  )}, ${formatUsd(PRICING.FLAT_FEE)} up to ${formatUsd(
    PRICING.FLAT_FEE_LIMIT
  )}, then ${PRICING.PERCENTAGE * 100}%.`,
};

const STORAGE_ROWS = [
  { preference: "auto", label: "Auto-ship after warehouse processing" },
  { preference: "approval", label: "Wait for your approval after inspection" },
  { preference: "hold", label: "Hold in the warehouse" },
] as const;

const INSPECTION_TIERS = Object.values(PRICING.inspection);

export default function PricingPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/pricing",
            name: "Pricing",
            description:
              "ShipIN's service fee bands, inspection tiers, storage terms and what every quote includes. No subscription.",
            dateModified: "2026-12-28",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Pricing", path: "/pricing" },
          ]),
          faqPageSchema("/pricing", PRICING_FAQS),
        ]}
      />
      <MarketingShell
        updated="December 28, 2026"
        title="Pricing that follows the work"
        description="ShipIN charges one service fee per request, plus any inspection or hold you choose. There is no subscription and nothing auto-renews. Freight and duties are itemised in the quote for your actual order."
      >
        <section aria-labelledby="bands">
          <h2
            id="bands"
            className="text-2xl font-bold text-gray-900 dark:text-white"
          >
            The service fee
          </h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {SERVICE_BANDS.map((band) => (
              <article
                key={band.id}
                className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900"
              >
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                  {band.code}
                </p>
                <h3 className="mt-2 text-lg font-semibold text-gray-900 dark:text-white">
                  {band.name}
                </h3>
                <p className="mt-1 text-2xl font-bold text-gray-900 dark:text-white">
                  {band.price}
                  <span className="ml-1 text-sm font-normal text-gray-600 dark:text-gray-400">
                    {band.unit}
                  </span>
                </p>
                <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">
                  {band.description}
                </p>
                <ul className="mt-3 space-y-1 text-sm text-gray-700 dark:text-gray-300">
                  {band.features.map((feature) => (
                    <li key={feature}>• {feature}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>

        <section aria-labelledby="quote" className="mt-12">
          <h2
            id="quote"
            className="text-2xl font-bold text-gray-900 dark:text-white"
          >
            What every quote includes
          </h2>
          <ul className="mt-4 space-y-2 text-gray-700 dark:text-gray-300">
            <li>
              <strong>Products</strong> - the price the Indian store charges,
              confirmed with you before purchase.
            </li>
            <li>
              <strong>Domestic delivery inside India</strong> - from the seller
              to the Mumbai hub.
            </li>
            <li>
              <strong>International freight</strong> - priced on the packed
              weight and destination after repacking.
            </li>
            <li>
              <strong>Duties</strong> - quoted before dispatch; DDP on every
              published corridor, or DDU with your own broker. See{" "}
              <Link
                href="/customs-duties"
                className="font-medium underline underline-offset-2"
              >
                customs and duties
              </Link>
              .
            </li>
            <li>
              <strong>Service fee</strong> - one of the bands above.
            </li>
          </ul>
          <p className="mt-4 text-gray-700 dark:text-gray-300">
            Orders above {formatUsd(PRICING.PERCENTAGE_LIMIT)} of products are
            quoted by hand. You approve the total once; nothing is collected on
            delivery.
          </p>
        </section>

        <section aria-labelledby="inspection" className="mt-12">
          <h2
            id="inspection"
            className="text-2xl font-bold text-gray-900 dark:text-white"
          >
            Inspection
          </h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-gray-300 dark:border-gray-700">
                  <th scope="col" className="py-2 pr-4 font-semibold">
                    Tier
                  </th>
                  <th scope="col" className="py-2 pr-4 font-semibold">
                    Price
                  </th>
                  <th scope="col" className="py-2 font-semibold">
                    What it covers
                  </th>
                </tr>
              </thead>
              <tbody className="text-gray-700 dark:text-gray-300">
                {INSPECTION_TIERS.map((tier) => (
                  <tr
                    key={tier.id}
                    className="border-b border-gray-200 dark:border-gray-800"
                  >
                    <th scope="row" className="py-3 pr-4 font-medium">
                      {tier.name}
                    </th>
                    <td className="py-3 pr-4">
                      {"priceLabel" in tier && tier.priceLabel
                        ? tier.priceLabel
                        : formatUsd(tier.price)}
                    </td>
                    <td className="py-3">{tier.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="storage" className="mt-12">
          <h2
            id="storage"
            className="text-2xl font-bold text-gray-900 dark:text-white"
          >
            Storage
          </h2>
          <p className="mt-2 text-gray-700 dark:text-gray-300">
            The free window follows the shipping preference you choose. After it
            ends, storage is {formatUsd(STORAGE_DAILY_FINE_USD)} per day.
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-gray-300 dark:border-gray-700">
                  <th scope="col" className="py-2 pr-4 font-semibold">
                    Preference
                  </th>
                  <th scope="col" className="py-2 pr-4 font-semibold">
                    Free storage
                  </th>
                  <th scope="col" className="py-2 font-semibold">
                    Hold fee
                  </th>
                </tr>
              </thead>
              <tbody className="text-gray-700 dark:text-gray-300">
                {STORAGE_ROWS.map((row) => (
                  <tr
                    key={row.preference}
                    className="border-b border-gray-200 dark:border-gray-800"
                  >
                    <th scope="row" className="py-3 pr-4 font-medium">
                      {row.label}
                    </th>
                    <td className="py-3 pr-4">
                      {getStorageParams(row.preference).freeStorageDays} days
                    </td>
                    <td className="py-3">
                      {row.preference === "hold"
                        ? formatUsd(PRICING.shipping.hold.price)
                        : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="paying" className="mt-12 space-y-3">
          <h2
            id="paying"
            className="text-2xl font-bold text-gray-900 dark:text-white"
          >
            Paying and refunds
          </h2>
          <p className="text-gray-700 dark:text-gray-300">
            Pay with PayPal or your ShipIN wallet balance. Nothing is charged
            before you approve the itemised quote, and the fee is collected
            once, not per item. PayPal orders add PayPal&rsquo;s processing fee
            at checkout; wallet balance does not.
          </p>
          <p className="text-gray-700 dark:text-gray-300">
            Cancel free before procurement starts: everything we received is
            refunded, minus the refund transaction fee PayPal itself keeps.
            After that, refunds follow the{" "}
            <Link
              href="/refund-policy"
              className="font-medium underline underline-offset-2"
            >
              Refund Policy
            </Link>
            .
          </p>
        </section>

        <section className="mt-12 rounded-2xl border border-purple-200 bg-purple-50 p-6 dark:border-purple-900 dark:bg-purple-950/40">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">
            Estimate your fees first
          </h2>
          <p className="mt-2 text-gray-700 dark:text-gray-300">
            The calculator applies these bands to a product total, including
            inspection and the storage window.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href="/calculator"
              className="rounded-lg bg-purple-700 px-5 py-3 font-semibold text-white hover:bg-purple-800"
            >
              Open the calculator
            </Link>
            <Link
              href="/login?next=/requests/new"
              className="rounded-lg border border-purple-300 px-5 py-3 font-semibold text-purple-800 hover:bg-purple-100 dark:border-purple-800 dark:text-purple-200 dark:hover:bg-purple-900/40"
            >
              Start a request
            </Link>
          </div>
        </section>

        <FaqBlock faqs={PRICING_FAQS} />
      </MarketingShell>
    </>
  );
}
