import Link from "next/link";

import MarketingShell from "@/components/marketing/MarketingShell";
import JsonLd from "@/components/seo/JsonLd";
import {
  COMPETITORS_CHECKED_ON,
  type CompetitorProfile,
} from "@/config/competitors";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

/**
 * The layout both comparison pages share.
 *
 * The table, the honest "where they win" list, the sources and the CTA were
 * identical in the two page files; only the profile and the heading differed.
 * Claims live in `config/competitors.ts` with their source, and the sources are
 * listed once at the bottom rather than linked from every row as well.
 */
export default function ComparisonPage({
  profile,
  title,
  description,
}: {
  profile: CompetitorProfile;
  title: string;
  description: string;
}) {
  const path = `/${profile.slug}-alternative`;

  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path,
            name: title,
            description,
            dateModified: COMPETITORS_CHECKED_ON,
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: `${profile.name} alternative`, path },
          ]),
        ]}
      />
      <MarketingShell
        title={title}
        description={profile.headline}
        updated={COMPETITORS_CHECKED_ON}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] border-collapse text-left text-sm">
            <caption className="sr-only">
              {profile.name} and ShipIN compared by topic. Sources for the{" "}
              {profile.name} column are listed under Sources.
            </caption>
            <thead>
              <tr className="border-b border-gray-300 dark:border-gray-700">
                <th scope="col" className="py-2 pr-4 font-semibold">
                  Topic
                </th>
                <th scope="col" className="py-2 pr-4 font-semibold">
                  {profile.name}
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
                    {row.theirs}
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
            Where {profile.name} is the better fit
          </h2>
          <p className="text-gray-700 dark:text-gray-300">
            A comparison that only lists the other side&rsquo;s weaknesses is an
            advertisement. These are the cases where we would tell you to use{" "}
            {profile.name} instead:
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
            {profile.name} forwards parcels you buy yourself; ShipIN buys them
            for you, so the payment step stops being the blocker. The fee is per
            request with no membership, and duties are quoted before dispatch
            rather than invoiced afterwards - see the{" "}
            <Link
              href="/pricing"
              className="font-medium underline underline-offset-2"
            >
              pricing page
            </Link>
            .
          </p>
        </section>

        <section className="mt-10 space-y-2">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
            Sources
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {profile.name} pages read on {COMPETITORS_CHECKED_ON}. Their terms
            can change; check the page before relying on a figure.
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
