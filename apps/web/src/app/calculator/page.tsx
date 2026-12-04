import type { Metadata } from "next";
import Link from "next/link";

import CalculatorForm from "./CalculatorForm";
import MarketingShell from "@/components/marketing/MarketingShell";
import JsonLd from "@/components/seo/JsonLd";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import { PRICING } from "@/config/pricing";
import { formatUsd } from "@/config/serviceBands";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/calculator") },
  robots: INDEX_ROBOTS,
  title: "Shipping Cost Calculator: ShipIN's Fees on a Purchase From India",
  description: `Estimate ShipIN's service fee, inspection and storage charges before you order from an Indian store. Free up to ${formatUsd(
    PRICING.FREE_SERVICE_LIMIT
  )}, ${formatUsd(PRICING.FLAT_FEE)} up to ${formatUsd(
    PRICING.FLAT_FEE_LIMIT
  )}, then ${PRICING.PERCENTAGE * 100}%.`,
};

export default function CalculatorPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/calculator",
            name: "Shipping cost calculator",
            description:
              "Estimate ShipIN's service fee, inspection and storage charges for a purchase from an Indian store. Freight and duties are quoted per destination before dispatch.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Cost calculator", path: "/calculator" },
          ]),
        ]}
      />
      <MarketingShell
        title="What ShipIN charges, before you order"
        description="Enter the value of the products you want to buy in India. The estimate covers our service fee, inspection and warehouse storage — the charges we set. International freight and import duty are quoted per destination, before dispatch."
      >
        <CalculatorForm />

        <section className="mt-12 space-y-4">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
            Why freight and duty are not in this number
          </h2>
          <p className="text-gray-700 dark:text-gray-300">
            Two parcels with the same invoice value can cost very different
            amounts to move: one is a phone, the other a folded cotton kurta.
            The freight depends on the packed weight and the destination, and
            the duty on the destination&rsquo;s customs rules for that product —
            so both are priced on your actual order, not on a slider.
          </p>
          <p className="text-gray-700 dark:text-gray-300">
            Your quote itemises product cost, domestic delivery inside India,
            international freight, the service fee and duties. You approve that
            total once, and nothing is added at delivery. The{" "}
            <Link
              href="/customs-duties"
              className="font-medium underline underline-offset-2"
            >
              customs and duties guide
            </Link>{" "}
            explains how the duty line is built.
          </p>
        </section>

        <section className="mt-12 space-y-4">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
            Consolidation is where the saving is
          </h2>
          <p className="text-gray-700 dark:text-gray-300">
            Shipping five parcels separately pays the first-kilo rate five
            times. Orders that reach the Mumbai hub inside the free storage
            window are packed under one manifest and repacked to cut volumetric
            weight, so you pay once for the batch. The{" "}
            <Link
              href="/pricing"
              className="font-medium underline underline-offset-2"
            >
              full pricing page
            </Link>{" "}
            lists the storage windows and the inspection tiers.
          </p>
        </section>

        <section className="mt-12 rounded-2xl border border-purple-200 bg-purple-50 p-6 dark:border-purple-900 dark:bg-purple-950/40">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">
            Ready to price the real order?
          </h2>
          <p className="mt-2 text-gray-700 dark:text-gray-300">
            Send the product links and the delivery address. The quote comes
            back with every line itemised before you pay anything.
          </p>
          <Link
            href="/login?next=/requests/new"
            className="mt-4 inline-flex rounded-lg bg-purple-700 px-5 py-3 font-semibold text-white hover:bg-purple-800"
          >
            Start a request
          </Link>
        </section>
      </MarketingShell>
    </>
  );
}
