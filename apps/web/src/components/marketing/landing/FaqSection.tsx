import Link from "next/link";

import { LANDING_FAQS } from "@/config/faqs";

import { ArrowUpRight } from "./icons";

const faqs = LANDING_FAQS;

export default function FaqSection({ startHref }: { startHref: string }) {
  return (
    <section className="section faq" id="faq">
      <div className="shell faq__grid">
        <div className="faq__intro">
          <p className="eyebrow">04 / Details</p>
          <h2 className="faq__title">Questions buyers ask first.</h2>
          <p className="faq__lede">
            Still unsure about a seller or a restricted item? Send the link and
            we will tell you before you commit.
          </p>
          <Link href={startHref} className="text-link text-link--arrow">
            Ask about your first order
            <ArrowUpRight />
          </Link>
        </div>

        <div className="faq__list">
          {faqs.map((faq) => (
            <details key={faq.question}>
              <summary>{faq.question}</summary>
              <p>{faq.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
