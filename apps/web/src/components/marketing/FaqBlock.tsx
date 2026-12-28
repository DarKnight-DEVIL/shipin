import type { FaqEntry } from "@/config/faqs";

/**
 * Visible FAQ list for public marketing pages.
 *
 * Rendered as a description list (not hidden behind JS) so crawlers and answer
 * engines read the same text the `FAQPage` JSON-LD on the page claims.
 */
export default function FaqBlock({
  faqs,
  title = "Frequently asked questions",
  id = "faq",
}: {
  faqs: readonly FaqEntry[];
  title?: string;
  id?: string;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mt-12">
      <h2
        id={`${id}-title`}
        className="text-2xl font-bold text-gray-900 dark:text-white"
      >
        {title}
      </h2>
      <dl className="mt-6 space-y-4">
        {faqs.map((faq) => (
          <div
            key={faq.question}
            className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900"
          >
            <dt className="font-semibold text-gray-900 dark:text-white">
              {faq.question}
            </dt>
            <dd className="mt-2 text-gray-700 dark:text-gray-300">
              {faq.answer}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
