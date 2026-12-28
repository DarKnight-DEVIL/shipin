import type { Metadata } from "next";

import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";

/**
 * The six published lanes from the Mumbai hub.
 *
 * This list used to live inside the landing page, which meant a corridor page
 * would have copied the transit and cut-off numbers and drifted from the table
 * customers read. Both now render from here, and the corridor pages are
 * generated from the same entries.
 *
 * Transit figures are door to door and exclude customs holds; cut-offs are the
 * days a manifest closes for dispatch.
 */
export interface Corridor {
  /** Public path, without the leading slash. */
  slug: string;
  /** The lane as the landing table names it. */
  route: string;
  /** Arrival city. */
  city: string;
  /** Country as it reads inside a sentence ("the UK"). */
  country: string;
  /** Country as a heading or meta title ("UK"). */
  countryName: string;
  transit: string;
  cutoff: string;
  /** Why this lane is the right one, in one sentence. */
  angle: string;
  /** What the dispatch cadence means when planning a batch. */
  cadence: string;
  /**
   * ISO date these transit and cut-off figures were last set. They are the
   * schedule we publish — no ops sign-off is recorded against them, so the
   * page must not call them "verified".
   */
  scheduleAsOf: string;
  /**
   * Official customs/postal authorities the lane cites for import rules and
   * duties. Cited so an answer engine can point a reader to the source of the
   * duty figures; each entry is a live official URL.
   */
  customsSources: readonly { name: string; url: string; what: string }[];
}

export const CORRIDORS: readonly Corridor[] = [
  {
    slug: "ship-from-india-to-uk",
    route: "Mumbai to London",
    city: "London",
    country: "the UK",
    countryName: "UK",
    transit: "5 to 7 days",
    cutoff: "Tue, Fri",
    angle:
      "Two dispatch windows a week with a five-to-seven-day transit: the default lane for UK-bound orders.",
    cadence:
      "Manifests close on Tuesday and Friday, so a cut-off is the deadline to aim for: a parcel packed after a window goes on a later manifest. Holding a second order for the same manifest only pays off if it is already on its way to the hub.",
    scheduleAsOf: "2026-12-04",
    customsSources: [
      {
        name: "GOV.UK — Import goods into the UK",
        url: "https://www.gov.uk/import-goods-into-the-uk-step-by-step",
        what: "the UK's import duty, VAT and licence rules for parcels",
      },
    ],
  },
  {
    slug: "ship-from-india-to-uae",
    route: "Mumbai to Dubai",
    city: "Dubai",
    country: "the UAE",
    countryName: "UAE",
    transit: "3 to 4 days",
    cutoff: "Daily",
    angle:
      "The shortest lane we publish, and the only one with a daily cut-off: three to four days door to door.",
    cadence:
      "A daily cut-off means there is no weekly batch to wait for. Consolidation pays off only if the second order reaches the hub within about a day of the first; otherwise ship the first parcel on its own.",
    scheduleAsOf: "2026-12-04",
    customsSources: [
      {
        name: "Dubai Customs",
        url: "https://www.dubaicustoms.gov.ae/",
        what: "the emirate's customs authority for the Dubai lane",
      },
    ],
  },
  {
    slug: "ship-from-india-to-singapore",
    route: "Mumbai to Singapore",
    city: "Singapore",
    country: "Singapore",
    countryName: "Singapore",
    transit: "3 to 5 days",
    cutoff: "Mon, Wed, Fri",
    angle:
      "Three departures a week and a three-to-five-day transit: the most frequent schedule on the network.",
    cadence:
      "The windows are at most two days apart, which makes holding a second order a poor trade: the storage time usually costs more than the freight it saves.",
    scheduleAsOf: "2026-12-04",
    customsSources: [
      {
        name: "Singapore Customs",
        url: "https://www.customs.gov.sg/",
        what: "GST, import duty and personal-shipment rules",
      },
    ],
  },
  {
    slug: "ship-from-india-to-germany",
    route: "Mumbai to Berlin",
    city: "Berlin",
    country: "Germany",
    countryName: "Germany",
    transit: "6 to 8 days",
    cutoff: "Wed, Sat",
    angle:
      "Mid-week and weekend departures with a six-to-eight-day transit, for orders that need to land in the EU.",
    cadence:
      "Two windows a week: plan to be ready before Wednesday or Saturday, and a parcel that misses a window joins the next manifest. With that gap, holding a second order for the same manifest is practical.",
    scheduleAsOf: "2026-12-04",
    customsSources: [
      {
        name: "German Customs (Zoll)",
        url: "https://www.zoll.de/EN/Home/home_node.html",
        what: "EU import duty and postal-consignment rules for Germany",
      },
    ],
  },
  {
    slug: "ship-from-india-to-usa",
    route: "Mumbai to New York",
    city: "New York",
    country: "the USA",
    countryName: "USA",
    transit: "7 to 9 days",
    cutoff: "Tue, Thu",
    angle:
      "Two departures a week to New York, on the lane where the 2025 US import changes matter most.",
    cadence:
      "Tuesday and Thursday windows pair with a seven-to-nine-day transit. Duty is settled before dispatch, so the receiver is not asked to pay it on arrival.",
    scheduleAsOf: "2026-12-04",
    customsSources: [
      {
        name: "U.S. Customs and Border Protection",
        url: "https://www.cbp.gov/trade/basic-import-export",
        what: "US import rules and the 2025 de minimis changes",
      },
    ],
  },
  {
    slug: "ship-from-india-to-canada",
    route: "Mumbai to Toronto",
    city: "Toronto",
    country: "Canada",
    countryName: "Canada",
    transit: "8 to 10 days",
    cutoff: "Thu",
    angle:
      "Our longest published transit — eight to ten days — with a single weekly departure.",
    cadence:
      "One window a week makes consolidation the default: aim to have orders at the hub before Thursday rather than paying a first-kilo rate per parcel. The hold option's free storage window is long enough to collect a batch.",
    scheduleAsOf: "2026-12-04",
    customsSources: [
      {
        name: "Canada Border Services Agency",
        url: "https://www.cbsa-asfc.gc.ca/import/menu-eng.html",
        what: "duty and import rules for commercial goods into Canada",
      },
    ],
  },
];

export function corridorHref(corridor: Corridor): string {
  return `/${corridor.slug}`;
}

export function corridorMetadata(corridor: Corridor): Metadata {
  const path = corridorHref(corridor);

  return {
    alternates: { canonical: canonicalUrl(path) },
    robots: INDEX_ROBOTS,
    title: `Shipping From India to ${corridor.countryName}: Transit and Cut-Offs`,
    description: `ShipIN's published ${corridor.route} lane: ${corridor.transit} door to door, dispatch cut-offs ${corridor.cutoff}, duties quoted before dispatch.`,
  };
}
