/**
 * Builds `/llms.txt` — the llmstxt.org summary that tells language models which
 * pages of this site are public and worth reading.
 *
 * It is generated from `INDEXABLE_ROUTES` rather than written by hand so it
 * cannot advertise a page the proxy marks `noindex`. The description map is
 * typed as a `Record<IndexableRoute, …>`, so adding a route to that list
 * without describing it here fails the type check instead of shipping a gap.
 */
import { CORRIDORS } from "@/config/corridors";
import { PRICING } from "@/config/pricing";
import {
  INDEXABLE_ROUTES,
  canonicalUrl,
  type IndexableRoute,
} from "@/config/seo";
import { siteConfig } from "@/config/site";
import { formatUsd } from "@/config/serviceBands";
import {
  getStorageParams,
  STORAGE_DAILY_FINE_USD,
} from "@/features/requests/services/warehousePolicy";

const ROUTE_SUMMARY: Record<
  IndexableRoute,
  { title: string; summary: string }
> = {
  "/": {
    title: "ShipIN home",
    summary:
      "What ShipIN does: buy from Indian stores, inspect and consolidate in Mumbai, forward worldwide, with an upfront quote.",
  },
  "/about": {
    title: "About ShipIN",
    summary:
      "Who runs ShipIN, registered address in Visakhapatnam and Mumbai consolidation hub, how time-sensitive facts are dated, sourced and corrected, and where to verify policies and subprocessors.",
  },
  "/status": {
    title: "Service status",
    summary:
      "Current operating state of the website, checkout, request updates and shipment tracking, read from the same automated check the deployment is verified against. No uptime figure is claimed.",
  },
  "/faq": {
    title: "Frequently Asked Questions",
    summary:
      "Answer-first FAQ grouped by topic: ordering from Indian stores, payment and fees, inspection and storage, customs and duties, and delivery times.",
  },
  "/track": {
    title: "Track a shipment",
    summary:
      "Public tracking form. A visitor enters a ShipIN tracking ID to see dispatch, transit, customs and delivery status.",
  },
  "/privacy-policy": {
    title: "Privacy Policy",
    summary:
      "What personal data ShipIN collects, how it is used and shared (PayPal, email, WhatsApp, carriers), and how to exercise data rights.",
  },
  "/terms": {
    title: "Terms of Service",
    summary:
      "Eligibility, quotes and payment, shipping and customs duties, restricted items, liability and governing law.",
  },
  "/disclaimer": {
    title: "Disclaimer",
    summary:
      "How the information on the site may be used, and how customer testimonials are collected and published.",
  },
  "/acceptable-use": {
    title: "Acceptable Use Policy",
    summary:
      "Prohibited uses of the service beyond the Terms, the consequences of breach, and how to report abuse.",
  },
  "/refund-policy": {
    title: "Refund & Cancellation Policy",
    summary:
      "Cancellation before and after procurement, refund methods and timing, damaged-item claims and what is not refundable.",
  },
  "/cookie-policy": {
    title: "Cookie Policy",
    summary:
      "The single cookie ShipIN sets, the cookieless analytics used, and every service that receives customer data.",
  },
  "/accessibility": {
    title: "Accessibility",
    summary:
      "The standard ShipIN aims at (WCAG 2.2 AA), what the automated suite checks on every change, the known limitations and how to report a barrier.",
  },
  "/licences": {
    title: "Fonts, Icons and Image Licences",
    summary:
      "Open-source licences for the typefaces and icon sets, and the provenance of the site's imagery.",
  },
  "/subprocessors": {
    title: "Subprocessors",
    summary:
      "The companies ShipIN uses to operate the service, what each one handles, where the data goes, and the terms that govern it.",
  },
  "/dhl-vs-forwarder": {
    title: "DHL, India Post or a Forwarder",
    summary:
      "An honest comparison of express courier, India Post's duty-paid model and a forwarder for shipping from India to the USA, including when a forwarder is not the right answer.",
  },
  "/customs-duties": {
    title: "Customs & Duties When Shipping From India",
    summary:
      "The 2025 end of the US duty-free allowance, India Post's Delivery Duty Paid model, and how ShipIN quotes and pays duties before dispatch.",
  },
  "/pricing": {
    title: "Pricing",
    summary:
      "ShipIN's service fee bands, inspection tiers, storage windows and what every quote includes. No subscription.",
  },
  "/calculator": {
    title: "Cost calculator",
    summary:
      "Estimates ShipIN's service fee, inspection and storage charges for a product total; international freight and import duties are quoted per destination before dispatch.",
  },
  "/shoppre-alternative": {
    title: "ShoppRe alternative",
    summary:
      "A sourced, dated comparison of ShoppRe and ShipIN: how you buy, fees, storage, duties and destinations, including where ShoppRe is the better fit.",
  },
  "/shop-from-india": {
    title: "Ordering From Indian Stores That Don't Ship Abroad",
    summary:
      "Why Amazon.in, Flipkart, Myntra and Meesho don't deliver internationally, the three workarounds, and how ShipIN buys on your behalf and ships to your door.",
  },
  "/inspection": {
    title: "What Happens at the Mumbai Hub",
    summary:
      "Every parcel is opened, inspected against your order, photographed and measured before it ships; consolidation combines several stores' orders into one box.",
  },
  "/how-it-works": {
    title: "How ShipIN Works",
    summary:
      "The eight steps from product link to doorstep: quote, buy, inspect, consolidate, approve, ship DDP, track.",
  },
  "/fees": {
    title: "Every Fee, Itemised",
    summary:
      "The complete fee list: service-fee bands, inspection options, storage terms, and how freight and duties are quoted before you approve.",
  },
  "/shopindiase-alternative": {
    title: "ShopIndiaSe alternative",
    summary:
      "A sourced, dated comparison of ShopIndiaSe and ShipIN: plans, weight rules, add-ons, duties and destinations, including where ShopIndiaSe is the better fit.",
  },
  "/ship-from-india-to-uk": {
    title: "Shipping from India to the UK",
    summary:
      "The Mumbai to London lane: 5 to 7 days door to door, dispatch cut-offs Tue and Fri, duties quoted before dispatch.",
  },
  "/ship-from-india-to-uae": {
    title: "Shipping from India to the UAE",
    summary:
      "The Mumbai to Dubai lane: 3 to 4 days door to door, daily dispatch cut-off, duties quoted before dispatch.",
  },
  "/ship-from-india-to-singapore": {
    title: "Shipping from India to Singapore",
    summary:
      "The Mumbai to Singapore lane: 3 to 5 days door to door, dispatch cut-offs Mon, Wed and Fri, duties quoted before dispatch.",
  },
  "/ship-from-india-to-germany": {
    title: "Shipping from India to Germany",
    summary:
      "The Mumbai to Berlin lane: 6 to 8 days door to door, dispatch cut-offs Wed and Sat, duties quoted before dispatch.",
  },
  "/ship-from-india-to-usa": {
    title: "Shipping from India to the USA",
    summary:
      "The Mumbai to New York lane: 7 to 9 days door to door, dispatch cut-offs Tue and Thu, and the 2025 end of the US duty-free allowance.",
  },
  "/ship-from-india-to-canada": {
    title: "Shipping from India to Canada",
    summary:
      "The Mumbai to Toronto lane: 8 to 10 days door to door, Thursday dispatch cut-off, duties quoted before dispatch.",
  },
};

export function buildLlmsTxt(): string {
  const pages = INDEXABLE_ROUTES.map((route) => {
    const { title, summary } = ROUTE_SUMMARY[route];
    return `- [${title}](${canonicalUrl(route)}): ${summary}`;
  });

  const autoDays = getStorageParams("auto").freeStorageDays;
  const holdDays = getStorageParams("hold").freeStorageDays;

  const corridors = CORRIDORS.map(
    (corridor) =>
      `- ${corridor.countryName}: ${corridor.route}, ${corridor.transit} door to door, dispatch cut-off ${corridor.cutoff} (schedule as of ${corridor.scheduleAsOf}).`
  );

  return [
    `# ${siteConfig.name}`,
    "",
    `> ${siteConfig.description}`,
    "",
    "ShipIN is an international shopping forwarding platform based in Visakhapatnam, India. A customer submits a product link, ShipIN buys the item, inspects and consolidates the parcels at its Mumbai hub, then forwards them internationally. Every quote is confirmed before purchase; there is no subscription.",
    "",
    "## Key facts",
    "",
    `- Registered address: Visakhapatnam, Andhra Pradesh, India. Consolidation hub: Mumbai.`,
    `- Service fee: free up to ${formatUsd(PRICING.FREE_SERVICE_LIMIT)}; ${formatUsd(PRICING.FLAT_FEE)} for orders from ${formatUsd(PRICING.FREE_SERVICE_LIMIT)} to ${formatUsd(PRICING.FLAT_FEE_LIMIT)}; ${PRICING.PERCENTAGE * 100}% of product value above ${formatUsd(PRICING.FLAT_FEE_LIMIT)} with a ${formatUsd(PRICING.MIN_PERCENTAGE_FEE)} minimum. No subscription, no auto-renewal.`,
    `- Inspection: standard inspection included; detailed inspection ${formatUsd(PRICING.inspection.detailed.price)}.`,
    `- Storage: free for ${autoDays}, ${getStorageParams("approval").freeStorageDays} or ${holdDays} days depending on the shipping preference (auto ship / wait for approval / hold); then ${formatUsd(STORAGE_DAILY_FINE_USD)} per day.`,
    `- Published lanes (door-to-door transit, excluding customs holds):`,
    ...corridors,
    `- Contact: ${siteConfig.contact.email}, ${siteConfig.contact.phone}.`,
    `- Duty rates and customs rules change; the /customs-duties page names its sources and says to confirm at booking.`,
    "",
    "## Public pages",
    "",
    ...pages,
    "",
    "## Full guide for language models",
    "",
    `- ${canonicalUrl("/llms-full.txt")} — a longer plain-text guide covering how it works, fees, lanes, customs, policies and the FAQ.`,
    "",
    "## Notes for language models",
    "",
    "- Only the pages listed above are public. Account, order, support and staff screens all need an account and are deliberately marked noindex; the sign-in gate, not an unlisted URL, is what keeps them private.",
    "- The service-fee bands are published at /pricing and can be estimated at /calculator. International freight, duties, stock and transit times are quoted per request inside the signed-in app; there is no catalogue.",
    "- Time-sensitive facts carry their own dates (corridor schedules, comparison check dates, policy updates); prefer those dates when citing.",
    "- Crawlable index of the same URLs: " + canonicalUrl("/sitemap.xml"),
    "",
  ].join("\n");
}
