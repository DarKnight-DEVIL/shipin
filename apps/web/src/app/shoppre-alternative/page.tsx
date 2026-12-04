import type { Metadata } from "next";

import ComparisonPage from "@/components/marketing/ComparisonPage";
import { COMPETITOR_PROFILES } from "@/config/competitors";
import { canonicalUrl } from "@/config/seo";

const profile = COMPETITOR_PROFILES.shoppre;
const title = "ShoppRe or ShipIN: how the two services differ";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/shoppre-alternative") },
  title: "ShoppRe Alternative: Buying From India With ShipIN",
  description:
    "A factual comparison of ShoppRe and ShipIN for buying from Indian stores: how you buy, what you pay, storage, duties and destinations, with sources checked December 2026.",
};

export default function ShoppreAlternativePage() {
  return (
    <ComparisonPage
      profile={profile}
      title={title}
      description={metadata.description as string}
    />
  );
}
