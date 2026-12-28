import type { Metadata } from "next";
import Link from "next/link";

import { SITE_FAQ_GROUPED, SITE_FAQ_FLAT } from "@/config/faqs";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import {
  breadcrumbSchema,
  faqPageSchema,
  webPageSchema,
} from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/faq") },
  robots: INDEX_ROBOTS,
  title: "Frequently Asked Questions",
  description:
    "Answers to the questions international buyers ask before their first order: what you can order, how payment works, fees and storage, and how customs and duties are handled.",
};

export default function FaqPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/faq",
            name: "Frequently Asked Questions",
            description:
              "Answers to the questions international buyers ask before their first order.",
            dateCreated: "2026-12-28",
            dateModified: "2026-12-28",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Frequently asked questions", path: "/faq" },
          ]),
          // The same de-duplicated list the page renders, so the markup and the
          // visible answers can never disagree.
          faqPageSchema("/faq", SITE_FAQ_FLAT),
        ]}
      />
      <LegalDocument
        title="Frequently Asked Questions"
        updated="December 28, 2026"
      >
        <p>
          Each answer leads with the direct response, then the detail. If a
          question is not here, send it to{" "}
          <Link
            href="/support"
            className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
          >
            support
          </Link>
          .
        </p>
        {SITE_FAQ_GROUPED.map((group) => (
          <section key={group.category} className="mb-12">
            <h2>{group.category}</h2>
            {group.faqs.map((faq) => (
              <div key={faq.question} className="mt-6">
                <h3>{faq.question}</h3>
                <p>{faq.answer}</p>
              </div>
            ))}
          </section>
        ))}
      </LegalDocument>
    </>
  );
}
