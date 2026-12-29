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
    <section id={id} aria-labelledby={`${id}-title`} className="mkt-faq">
      <h2 id={`${id}-title`}>{title}</h2>
      <dl className="mkt-faq__list">
        {faqs.map((faq) => (
          <div key={faq.question} className="mkt-faq__item">
            <dt>{faq.question}</dt>
            <dd>{faq.answer}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
