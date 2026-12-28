import type { Metadata } from "next";
import { siteConfig } from "@/config/site";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";

/**
 * Landing page metadata.
 * This route is a server component so Next can resolve page-level open graph /
 * title metadata. The interactive UI lives in LandingShell.
 */

export const metadata: Metadata = {
  title: {
    default: "ShipIN - International Shopping Forwarding Platform",
    template: "%s | ShipIN",
  },
  description:
    "ShipIN lets global shoppers forward parcels from India and overseas to their doorstep. Inspect, pack, and forward purchases from marketplaces, stores, and warehouses worldwide.",
  keywords: [
    "international shipping forwarding",
    "parcel forwarding India",
    "shopping forwarding service",
    "ShipIN",
    "global parcel delivery",
  ],
  authors: [{ name: "ShipIN", url: siteConfig.url }],
  openGraph: {
    title: "ShipIN - International Shopping Forwarding Platform",
    description:
      "Forward international purchases from India and overseas to your address worldwide. Inspect, repack, and ship with ShipIN.",
    type: "website",
    locale: "en_IN",
    url: siteConfig.url,
    siteName: siteConfig.name,
    images: [
      {
        url: siteConfig.ogImage,
        width: 1200,
        height: 630,
        alt: "ShipIN - International Shipping Forwarding",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "ShipIN - International Shopping Forwarding Platform",
    description:
      "Forward international purchases from India and overseas to your address worldwide.",
    images: [siteConfig.ogImage],
    creator: siteConfig.twitterHandle,
  },
  alternates: { canonical: canonicalUrl("/") },
  robots: INDEX_ROBOTS,
};

import JsonLd from "@/components/seo/JsonLd";
import { LANDING_FAQS } from "@/config/faqs";
import { faqPageSchema, serviceSchema } from "@/lib/seo/structuredData";
import LandingShell from "./_landing/LandingShell";

export default function HomePage() {
  return (
    <>
      {/*
       * Organization + WebSite are emitted by the root layout on every page; the
       * landing page adds the Service it sells and the visible FAQ.
       */}
      <JsonLd data={[serviceSchema(), faqPageSchema("/", LANDING_FAQS)]} />
      <LandingShell />
    </>
  );
}
