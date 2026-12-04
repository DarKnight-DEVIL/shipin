import type { Metadata } from "next";
import Link from "next/link";

import MarketingShell from "@/components/marketing/MarketingShell";
import JsonLd from "@/components/seo/JsonLd";
import {
  COMPETITORS_CHECKED_ON,
  COMPETITOR_PROFILES,
} from "@/config/competitors";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

const profile = COMPETITOR_PROFILES.shopindiase;

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/shopindiase-alternative") },
  robots: INDEX_ROBOTS,
  title: "ShopIndiaSe Alternative: Buying From India With ShipIN",
  description:
    "A factual comparison of ShopIndiaSe and ShipIN for buying from Indian stores: plans, storage, weight rules, add-ons, duties and destinations, sourced December 2026.",
};

export default function ShopindiaseAlternativePage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/shopindiase-alternative",
            name: "ShopIndiaSe alternative",
            description:
              "A sourced comparison of ShopIndiaSe and ShipIN for buying from Indian stores, covering plans, fees, weight rules, add-ons and duties.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            {
              name: "ShopIndiaSe alternative",
              path: "/shopindiase-alternative",
            },
          ]),
        ]}
      />
      <MarketingShell
        title="ShopIndiaSe or ShipIN: how the two services differ"
        description={profile.headline}
        updated={COMPETITORS_CHECKED_ON}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] border-collapse text-left text-sm">
            <caption className="sr-only">
              ShopIndiaSe and ShipIN compared by topic, with a source link for
              each ShopIndiaSe claim.
            </caption>
            <thead>
              <tr className="border-b border-gray-300 dark:border-gray-700">
                <th scope="col" className="py-2 pr-4 font-semibold">
                  Topic
                </th>
                <th scope="col" className="py-2 pr-4 font-semibold">
                  ShopIndiaSe
                </th>
                <th scope="col" className="py-2 font-semibold">
                  ShipIN
                </th>
              </tr>
            </thead>
            <tbody className="align-top">
              {profile.rows.map((row) => (
                <tr
                  key={row.topic}
                  className="border-b border-gray-200 dark:border-gray-800"
                >
                  <th
                    scope="row"
                    className="w-40 py-3 pr-4 font-medium text-gray-900 dark:text-white"
                  >
                    {row.topic}
                  </th>
                  <td className="py-3 pr-4 text-gray-700 dark:text-gray-300">
                    {row.theirs}{" "}
                    <a
                      href={row.source}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="whitespace-nowrap text-xs underline underline-offset-2"
                    >
                      source
                    </a>
                  </td>
                  <td className="py-3 text-gray-900 dark:text-gray-100">
                    {row.ours}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="mt-10 space-y-3">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
            Where ShopIndiaSe is the better fit
          </h2>
          <p className="text-gray-700 dark:text-gray-300">
            A comparison that only lists the other side&rsquo;s weaknesses is an
            advertisement. These are the cases where we would tell you to use
            ShopIndiaSe instead:
          </p>
          <ul className="list-disc space-y-2 pl-5 text-gray-700 dark:text-gray-300">
            {profile.whereTheyWin.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </section>

        <section className="mt-10 space-y-3">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
            Where ShipIN is different
          </h2>
          <p className="text-gray-700 dark:text-gray-300">
            ShopIndiaSe is built to forward parcels you buy yourself. ShipIN
            buys them for you: send product links, approve one itemised quote,
            and the service fee is charged per request with no membership. See
            the{" "}
            <Link
              href="/pricing"
              className="font-medium underline underline-offset-2"
            >
              pricing page
            </Link>{" "}
            and the{" "}
            <Link
              href="/calculator"
              className="font-medium underline underline-offset-2"
            >
              calculator
            </Link>
            . Duties are quoted before dispatch rather than collected at
            delivery.
          </p>
        </section>

        <section className="mt-10 space-y-2">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
            Sources
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            ShopIndiaSe pages read on {COMPETITORS_CHECKED_ON}. Their terms can
            change; check the page before relying on a figure.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {profile.sources.map((source) => (
              <li key={source.url}>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="underline underline-offset-2"
                >
                  {source.label}
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-10 rounded-2xl border border-purple-200 bg-purple-50 p-6 dark:border-purple-900 dark:bg-purple-950/40">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">
            Price your own order
          </h2>
          <p className="mt-2 text-gray-700 dark:text-gray-300">
            Send the product links and the destination. The quote itemises
            products, freight, duties, inspection and the service fee before you
            approve it.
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
