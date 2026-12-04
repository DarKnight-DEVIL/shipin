import Link from "next/link";

import { ArrowUpRight } from "./icons";

const faqs = [
  {
    question: "What can I order?",
    answer:
      "Anything sold by an Indian retailer that can be legally exported. Send the product URL. If the seller will not ship domestically, we arrange pickup from their store.",
  },
  {
    question: "How does payment work?",
    answer:
      "We quote in your billing currency and you approve once. ShipIN settles with the seller in INR, then invoices the consolidated total with freight and duties itemised line by line.",
  },
  {
    question: "Can I combine orders from different stores?",
    answer:
      "Yes. Orders that reach the hub inside the free storage window ship as one manifest, so several stores can arrive as a single parcel.",
  },
  {
    question: "What happens if an item arrives damaged?",
    answer:
      "Nothing leaves the hub without a photo set. If an item is wrong or damaged on arrival, we hold the shipment, send you the images, and replace or refund it before dispatch.",
  },
  {
    question: "Do you handle customs and duties?",
    answer:
      "We file export documents from India and quote import duties before dispatch. DDP delivery is available on all corridors. If you use your own broker, choose DDU at checkout.",
  },
  {
    question: "How long does a request take?",
    answer:
      "Published lane transit is 3 to 10 days door to door; the corridor table above lists each lane, and customs holds add time on top. A quote is usually back within one business day, and inspection happens the day your parcel reaches the hub.",
  },
];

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
