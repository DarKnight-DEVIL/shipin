/**
 * Frequently asked questions, in one place.
 *
 * The same arrays drive the visible `<details>` lists and the `FAQPage`
 * structured data, so an answer can never exist in the markup an AI answer
 * engine reads without also existing on the page (search engines treat a
 * mismatch as cloaking). Answers must stay consistent with the pricing,
 * storage and customs pages; prefer linking those pages over adding numbers
 * that live somewhere else.
 */
export interface FaqEntry {
  question: string;
  answer: string;
}

/** The eight how-it-works steps (visible on /how-it-works and in HowTo). */
export const HOW_TO_STEPS = [
  {
    name: "Send the links",
    text: "Paste the product URLs from any Indian store plus your delivery address. Restricted or prohibited items are declined before any money moves.",
  },
  {
    name: "Approve the quote",
    text: "A quote usually comes back within one business day, showing product cost, freight, service fee and import duties separately in your billing currency. Nothing is bought until you approve it.",
  },
  {
    name: "We buy",
    text: "ShipIN pays the seller in INR once you approve the quote.",
  },
  {
    name: "Receive and inspect at the Mumbai hub",
    text: "Every parcel is opened, checked against your order and photographed the day it reaches the hub. Standard inspection is included; detailed inspection is available.",
  },
  {
    name: "Consolidate",
    text: "Orders from different stores that arrive inside the free storage window are combined into one box, one manifest and one international base charge.",
  },
  {
    name: "Approve the international leg",
    text: "Choose auto ship, wait for approval, or hold. The international leg ships only on the option you pick.",
  },
  {
    name: "Ship DDP and clear customs",
    text: "We file the export documents from India; import duties were already in the quote you approved, so nothing is collected on delivery.",
  },
  {
    name: "Track to your door",
    text: "The tracking page shows dispatched, in transit, customs and delivered checkpoints with timestamps; published lane transit is 3 to 10 days door to door.",
  },
] as const;

/** Home page FAQ (the landing FaqSection). */
export const LANDING_FAQS: readonly FaqEntry[] = [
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
      "Published lane transit is 3 to 10 days door to door; the corridor table lists each lane, and customs holds add time on top. A quote is usually back within one business day, and inspection happens the day your parcel reaches the hub.",
  },
];

/** Pricing page FAQ, derived from the same bands the page charges. */
export const PRICING_FAQS: readonly FaqEntry[] = [
  {
    question: "Is there a subscription or monthly fee?",
    answer:
      "No. ShipIN charges one service fee per request based on the product total: free up to $10, $5 for orders from $10 to $30, then 10% of the product value with a $10 minimum. Nothing auto-renews.",
  },
  {
    question: "What do inspection and storage cost?",
    answer:
      "Standard inspection (correct item and visible damage check) is included. Detailed inspection with extra photos and accessory verification is $5. Storage is free for 3, 7 or 14 days depending on whether you choose auto ship, wait for approval, or hold; after that it is $3 per day.",
  },
  {
    question: "Are freight and import duties part of the service fee?",
    answer:
      "No. Freight and import duties are quoted per request for your actual order and shown as separate lines in the quote you approve. The service fee applies to the product total only.",
  },
  {
    question: "When do I approve the charges?",
    answer:
      "You approve one itemised quote before anything is bought, and approve the international leg before it ships. No charge is taken without an approval.",
  },
];

/** How-it-works FAQ (used on /how-it-works). */
export const HOW_IT_WORKS_FAQS: readonly FaqEntry[] = [
  {
    question: "How long does a quote take?",
    answer:
      "A quote usually comes back within one business day. It shows product cost, freight, service fee and import duties as separate lines in your billing currency.",
  },
  {
    question: "When am I charged?",
    answer:
      "Nothing is bought until you approve the itemised quote. You approve once before procurement and again before the international leg ships.",
  },
  {
    question: "How long does delivery take?",
    answer:
      "Published lane transit is 3 to 10 days door to door depending on destination, excluding customs holds. Each corridor page lists its transit window and dispatch cut-off days.",
  },
  {
    question: "Can I use my own customs broker?",
    answer:
      "Yes. DDP delivery is available on every corridor, or you can choose DDU at checkout and clear customs with your own broker.",
  },
];

/** Customs page FAQ (keeps the visible section and the FAQPage schema aligned). */
export const CUSTOMS_FAQS: readonly FaqEntry[] = [
  {
    question: "Will I pay duty on every shipment?",
    answer:
      "On shipments to the USA, yes - there is no duty-free floor any more. Other corridors have their own thresholds and rates, which are part of the quote you approve.",
  },
  {
    question: "Who pays the duty - me or the sender?",
    answer:
      "On a ShipIN request, you do, inside the quote you approve - that is what DDP means here. Nothing is collected from you again on delivery.",
  },
  {
    question: "Can I reduce duty by declaring less?",
    answer:
      "No. We declare what was actually paid. An understated declaration exposes your shipment to seizure and penalties, and we will not do it.",
  },
  {
    question: "Where do these rules come from?",
    answer:
      "Import duty rates are set by the destination country's customs authority; the 2025 US changes came through Executive Order 14324 and the CBP rules that followed it. India Post's DDP resumption was announced by India's Department of Posts. Both sides have changed the details more than once - treat any fixed number you read (including on this page) as needing confirmation at booking time.",
  },
];

/** Shop-from-India FAQ (keeps the visible section and the schema aligned). */
export const SHOP_FROM_INDIA_FAQS: readonly FaqEntry[] = [
  {
    question: "Can you order from any Indian website?",
    answer:
      "Any Indian retailer whose items can be legally exported. If a seller will not ship domestically, we arrange pickup from their store. Restricted and prohibited items are declined.",
  },
  {
    question: "Do I need an Indian card or an Indian account?",
    answer:
      "No. That is the point of the buying service - ShipIN pays the seller in INR and you settle with us in your billing currency, once, against the itemised quote.",
  },
  {
    question: "Can I combine orders from different stores?",
    answer:
      "Yes. Orders that reach the hub inside the free storage window ship as one manifest - several stores, one parcel, one international base charge.",
  },
  {
    question: "What if the item that arrives is wrong?",
    answer:
      "Nothing leaves the hub without a photo set. If an item is wrong or damaged on arrival, we hold the shipment, send you the images, and replace or refund it before dispatch.",
  },
];

/**
 * Merged FAQ entry set for the dedicated `/faq` answer hub page.
 *
 * Declared last on purpose: it composes the arrays above, so every reference
 * is initialised. The hub renders exactly this list and feeds the same list to
 * its `FAQPage` schema, so the page and the markup cannot drift apart.
 */
export const SITE_FAQS: readonly {
  category: string;
  faqs: readonly FaqEntry[];
}[] = [
  {
    category: "Ordering and purchasing",
    faqs: LANDING_FAQS,
  },
  {
    category: "Pricing, fees and storage",
    faqs: PRICING_FAQS,
  },
  {
    category: "Process and timelines",
    faqs: HOW_IT_WORKS_FAQS,
  },
  {
    category: "Customs and duties",
    faqs: CUSTOMS_FAQS,
  },
  {
    category: "Ordering from Indian stores",
    faqs: SHOP_FROM_INDIA_FAQS,
  },
] as const;

/**
 * De-duplicated view of `SITE_FAQS`, ordered by category. Some questions appear
 * in more than one source array (e.g. "combine orders from different stores"
 * lives in both the landing and the shop-from-India set, with slightly different
 * answers); on a single hub page a question should appear once. The first
 * category to hold a question keeps it. `SITE_FAQ_FLAT` and `SITE_FAQ_GROUPED`
 * are built from the same pass so the visible page and the `FAQPage` schema
 * can never disagree about which questions ship.
 */
const dedupPass = (() => {
  const seen = new Set<string>();
  const grouped = SITE_FAQS.map((category) => {
    const faqs = category.faqs.filter((faq) => {
      if (seen.has(faq.question)) return false;
      seen.add(faq.question);
      return true;
    });
    return { category: category.category, faqs };
  });
  return {
    grouped: grouped.filter((category) => category.faqs.length > 0),
    flat: grouped.flatMap((category) => category.faqs),
  };
})();

/** The hub's questions in reading order, grouped for the visible page. */
export const SITE_FAQ_GROUPED: readonly {
  category: string;
  faqs: readonly FaqEntry[];
}[] = dedupPass.grouped;

/** The hub's flat question list - the exact set the `FAQPage` schema emits. */
export const SITE_FAQ_FLAT: readonly FaqEntry[] = dedupPass.flat;
