import type { Metadata } from "next";

import ComparisonPage from "@/components/marketing/ComparisonPage";
import { COMPETITOR_PROFILES } from "@/config/competitors";
import { canonicalUrl } from "@/config/seo";

const profile = COMPETITOR_PROFILES.shopindiase;
const title = "ShopIndiaSe or ShipIN: how the two services differ";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/shopindiase-alternative") },
  title: "ShopIndiaSe Alternative: Buying From India With ShipIN",
  description:
    "A factual comparison of ShopIndiaSe and ShipIN for buying from Indian stores: plans, storage, weight rules, add-ons, duties and destinations, sourced December 2026.",
};

export default function ShopindiaseAlternativePage() {
  return (
    <ComparisonPage
      profile={profile}
      title={title}
      description={metadata.description as string}
    />
  );
}
