import type { Metadata } from "next";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/subprocessors") },
  robots: INDEX_ROBOTS,
  title: "Subprocessors",
  description:
    "The companies ShipIN uses to operate the service, what each one handles, where the data goes, and the terms that govern it.",
};

/**
 * One row per third party that touches customer data, in the order a
 * customer is likely to care about. Every row is a fact about the shipped
 * configuration, not a plan: the privacy policy's sharing table names the
 * same parties, and this page adds where each one keeps data and which
 * terms govern the relationship. A subprocessor added to the code before it
 * is added here is a disclosure gap - the row list and the integrations
 * must move together.
 */
const SUBPROCESSORS = [
  {
    name: "Vercel Inc.",
    role: "Staging environment and build cache",
    data: "Staging and test data only. Production hosting moved to Cloudflare, so Vercel no longer receives production customer data, and no Vercel analytics product is used",
    region: "United States (primary processing facilities)",
    terms: "vercel.com/legal/dpa",
    termsUrl: "https://vercel.com/legal/dpa",
    note: "Vercel's Data Processing Addendum applies to Pro and Enterprise plans and forms part of the service agreement.",
  },
  {
    name: "Google (Firebase and Google Cloud)",
    role: "Accounts, database, bot protection, email relay",
    data: "Credentials and profile data (Firebase Authentication), your requests and their state (Firestore), App Check attestation signals, and transactional email sent through the operator's Gmail SMTP relay",
    region:
      "Google data centers; data location governed by the Google Cloud terms",
    terms:
      "Firebase Data Processing and Security Terms; Cloud Data Processing Addendum",
    termsUrl: "https://cloud.google.com/terms/data-processing-addendum",
    note: "The Data Processing Addendum is incorporated into the Google Cloud Platform terms that govern Firestore, Authentication and App Check - it applies by using the service, with no separate acceptance step.",
  },
  {
    name: "PayPal",
    role: "Payment processing",
    data: "Order identifiers, amounts and the email you use to pay",
    region: "PayPal's global infrastructure",
    terms: "PayPal Privacy Policy and user agreement",
    termsUrl: "https://www.paypal.com/webapps/mpp/ua/privacy-full",
    note: "PayPal processes payment data as an independent controller under its own privacy policy, not as a subprocessor acting on our instructions.",
  },
  {
    name: "Meta (WhatsApp Business API)",
    role: "Order status messages, only if you opt in",
    data: "Phone number and the message content of the updates you asked for",
    region: "Meta's global infrastructure",
    terms: "WhatsApp Business Solution Terms and Meta Privacy Policy",
    termsUrl: "https://www.facebook.com/legal/WhatsApp/additional-terms",
    note: "Opt-in per notification channel; turning the channel off in your notification settings stops the messages.",
  },
  {
    name: "Cloudflare, Inc.",
    role: "Object storage (R2) for shipment photos and documents",
    data: "Warehouse inspection photos and shipment documents attached to your request",
    region: "Cloudflare R2 storage location configured for this bucket",
    terms:
      "Cloudflare Data Processing Addendum (v6.4), part of the self-serve agreement",
    termsUrl: "https://www.cloudflare.com/cloudflare-customer-dpa/",
    note: "The DPA forms part of the Cloudflare agreement that governs the bucket.",
  },
  {
    name: "Functional Software, Inc. (Sentry)",
    role: "Error monitoring and session replay",
    data: "Technical error data and privacy-masked session replays as described in the Privacy Policy - text, form inputs and media are masked or blocked, and request/response bodies are not recorded",
    region: "United States",
    terms:
      "Sentry Data Processing Addendum; subprocessor list published at sentry.io/legal/subprocessors",
    termsUrl: "https://sentry.io/legal/dpa/",
    note: "The DPA takes effect when accepted electronically; Sentry publishes its own subprocessor list with an RSS change feed.",
  },
  {
    name: "Upstash Inc.",
    role: "Rate limiting and login-abuse protection",
    data: "Short-lived, hashed rate-limit counters keyed by IP address - no message content, no profile data",
    region: "Upstash global edge regions",
    terms: "Upstash Terms of Service",
    termsUrl: "https://upstash.com/terms",
    note: "Counters expire within minutes; no published data processing addendum was found when this page was last updated (2026-12-03), so the terms of service govern.",
  },
] as const;

export default function SubprocessorsPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/subprocessors",
            name: "Subprocessors",
            description:
              "The companies ShipIN uses to operate the service, what each one handles, where the data goes, and the terms that govern it.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Subprocessors", path: "/subprocessors" },
          ]),
        ]}
      />
      <LegalDocument title="Subprocessors" updated="December 3, 2026">
        <section id="summary" className="mb-12">
          <h2>1. In short</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              These are the companies we rely on to run ShipIN. Each one handles
              a specific job, listed below with the data involved.
            </li>
            <li>
              We do not sell your data, and none of these companies may use it
              for advertising.
            </li>
            <li>
              When this list changes, we update this page and the Privacy
              Policy&apos;s sharing table together.
            </li>
          </ul>
        </section>

        <section id="list" className="mb-12">
          <h2>2. The list</h2>
          <div className="space-y-6">
            {SUBPROCESSORS.map((sp) => (
              <div
                key={sp.name}
                className="border border-gray-200 dark:border-gray-700 rounded-lg p-4"
              >
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
                  {sp.name}
                </h3>
                <dl className="grid grid-cols-1 sm:grid-cols-[10rem_1fr] gap-x-4 gap-y-1 text-sm">
                  <dt className="font-medium text-gray-500 dark:text-gray-400">
                    Role
                  </dt>
                  <dd>{sp.role}</dd>
                  <dt className="font-medium text-gray-500 dark:text-gray-400">
                    Data involved
                  </dt>
                  <dd>{sp.data}</dd>
                  <dt className="font-medium text-gray-500 dark:text-gray-400">
                    Where
                  </dt>
                  <dd>{sp.region}</dd>
                  <dt className="font-medium text-gray-500 dark:text-gray-400">
                    Governing terms
                  </dt>
                  <dd>
                    <a
                      href={sp.termsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {sp.terms}
                    </a>
                  </dd>
                  <dt className="font-medium text-gray-500 dark:text-gray-400">
                    Note
                  </dt>
                  <dd>{sp.note}</dd>
                </dl>
              </div>
            ))}
          </div>
        </section>

        <section id="changes" className="mb-12">
          <h2>3. Changes to this list</h2>
          <p>
            Adding a subprocessor is a change to how your data is handled, so it
            is announced by updating this page and the Privacy Policy before the
            integration ships, not after. Questions about any entry go to the
            contact in the{" "}
            <a
              href="/terms"
              className="text-blue-600 dark:text-blue-400 underline hover:no-underline"
            >
              Terms of Service
            </a>
            .
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
