import type { Metadata } from "next";
import Link from "next/link";

import CalculatorForm from "./CalculatorForm";
import PublicChrome from "@/components/marketing/PublicChrome";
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
      <PublicChrome
        updated="December 28, 2026"
        title="What ShipIN charges, before you order"
        description="Enter the value of the products you want to buy in India. The estimate covers our service fee, inspection and warehouse storage - the charges we set. International freight and import duty are quoted per destination, before dispatch."
      >
        <CalculatorForm />

        <section className="mkt-cta">
          <h2>Ready to price the real order?</h2>
          <p>
            Send the product links and the delivery address. The quote comes
            back with every line itemised before you pay anything.
          </p>
          <div className="mkt-actions">
            <Link
              href="/login?next=/requests/new"
              className="mkt-btn mkt-btn--primary"
            >
              Start a request
            </Link>
          </div>
        </section>
      </PublicChrome>
    </>
  );
}
