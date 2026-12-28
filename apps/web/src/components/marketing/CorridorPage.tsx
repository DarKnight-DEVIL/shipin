import Link from "next/link";

import MarketingShell from "@/components/marketing/MarketingShell";
import JsonLd from "@/components/seo/JsonLd";
import { corridorHref, type Corridor } from "@/config/corridors";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

/**
 * One published lane.
 *
 * The six routes share a layout, not a script: the transit, cut-off cadence and
 * the advice that follows from it come from `config/corridors.ts`, so each
 * page says something only true of that lane. Two blocks went on review: the
 * generic "what a request includes" list (it repeated the landing page) and a
 * sibling-corridor list (the marketing footer already links all six).
 */
export default function CorridorPage({ corridor }: { corridor: Corridor }) {
  const path = corridorHref(corridor);
  const title = `Shipping from India to ${corridor.countryName}`;

  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path,
            name: title,
            description: `ShipIN's ${corridor.route} lane: ${corridor.transit} door to door, dispatch cut-offs ${corridor.cutoff}, duties quoted before dispatch.`,
            dateModified: corridor.scheduleAsOf,
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: title, path },
          ]),
        ]}
      />
      <MarketingShell
        title={title}
        description={`Buy from Indian stores and ship to ${corridor.city} on a published lane: ${corridor.transit} door to door, dispatch cut-offs ${corridor.cutoff}.`}
        updated={corridor.scheduleAsOf}
        updatedLabel="Schedule as of"
      >
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: "Lane", value: corridor.route },
            { label: "Transit", value: `${corridor.transit} door to door` },
            { label: "Manifest cut-offs", value: corridor.cutoff },
            { label: "Hub", value: "Mumbai" },
          ].map((fact) => (
            <div
              key={fact.label}
              className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900"
            >
              <dt className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                {fact.label}
              </dt>
              <dd className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-gray-600 dark:text-gray-300">
          A cut-off is when a manifest closes for that lane; dispatch is
          confirmed on the request once the carrier has the parcel. Transit
          excludes customs holds, and freight is quoted per consolidated
          manifest after repacking, not per parcel. These figures are the
          schedule we publish, so confirm the cut-off for your shipment before
          booking.
        </p>

        <section className="mt-12 space-y-3">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
            Why this lane
          </h2>
          <p className="text-gray-700 dark:text-gray-300">{corridor.angle}</p>
          <p className="text-gray-700 dark:text-gray-300">{corridor.cadence}</p>
        </section>

        <section className="mt-12 space-y-3">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
            Duty and what it costs
          </h2>
          {corridor.countryName === "USA" ? (
            <p className="text-gray-700 dark:text-gray-300">
              Since August 2025 there is no duty-free allowance for parcels
              entering the USA from India, so every shipment pays duty. On a
              ShipIN request it is quoted before dispatch and appears as its own
              line in the total you approve - see{" "}
              <Link
                href="/customs-duties"
                className="font-medium underline underline-offset-2"
              >
                Customs &amp; Duties
              </Link>{" "}
              for the rate that applies on the postal route.
            </p>
          ) : (
            <p className="text-gray-700 dark:text-gray-300">
              Duty is set by {corridor.country}&rsquo;s customs authority and
              depends on the item, so it is priced on your order rather than
              estimated per kilo - quoted before dispatch and itemised in the
              total you approve.
            </p>
          )}
          <p className="text-gray-700 dark:text-gray-300">
            The service fee is published in full on the{" "}
            <Link
              href="/pricing"
              className="font-medium underline underline-offset-2"
            >
              pricing page
            </Link>
            ; the{" "}
            <Link
              href="/calculator"
              className="font-medium underline underline-offset-2"
            >
              calculator
            </Link>{" "}
            estimates it, plus inspection and storage, from a product total.
            International freight to {corridor.city} is quoted per consolidated
            manifest.
          </p>

          <div className="mt-6 space-y-3">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
              Where the rules come from
            </h3>
            <ul className="list-disc space-y-2 pl-5 text-gray-700 dark:text-gray-300">
              {corridor.customsSources.map((source) => (
                <li key={source.url}>
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium underline underline-offset-2"
                  >
                    {source.name}
                  </a>{" "}
                  - {source.what}.
                </li>
              ))}
            </ul>
            <p className="text-gray-700 dark:text-gray-300">
              Prohibited and restricted items are listed in the{" "}
              <Link
                href="/acceptable-use"
                className="font-medium underline underline-offset-2"
              >
                Acceptable Use Policy
              </Link>
              , and the{" "}
              <Link
                href="/customs-duties"
                className="font-medium underline underline-offset-2"
              >
                Customs &amp; Duties guide
              </Link>{" "}
              explains the DDP model and the 2025 US change. Rates and lists
              change - confirm against the authority above at booking time.
            </p>
          </div>
        </section>

        <section className="mt-12 rounded-2xl border border-purple-200 bg-purple-50 p-6 dark:border-purple-900 dark:bg-purple-950/40">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">
            Price your order to {corridor.city}
          </h2>
          <p className="mt-2 text-gray-700 dark:text-gray-300">
            Send the product links and the delivery address. The quote itemises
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
