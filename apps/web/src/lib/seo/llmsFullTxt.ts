/**
 * Builds `/llms-full.txt` — a self-contained plain-text guide for language
 * models and answer engines.
 *
 * `/llms.txt` is the index; this file is the reference. It is generated from
 * the same configuration modules the pages render from (pricing, storage,
 * corridors, FAQ, site identity) so a fact quoted by an assistant cannot
 * disagree with the page a customer would read.
 */
import { CORRIDORS } from "@/config/corridors";
import {
  CUSTOMS_FAQS,
  HOW_IT_WORKS_FAQS,
  LANDING_FAQS,
  PRICING_FAQS,
  SHOP_FROM_INDIA_FAQS,
  HOW_TO_STEPS,
  type FaqEntry,
} from "@/config/faqs";
import { PRICING } from "@/config/pricing";
import { canonicalUrl } from "@/config/seo";
import { formatUsd } from "@/config/serviceBands";
import { siteConfig } from "@/config/site";
import {
  getStorageParams,
  STORAGE_DAILY_FINE_USD,
} from "@/features/requests/services/warehousePolicy";

function faqBlock(faqs: readonly FaqEntry[]): string {
  return faqs.map((faq) => `### ${faq.question}\n\n${faq.answer}`).join("\n\n");
}

export function buildLlmsFullTxt(): string {
  const autoDays = getStorageParams("auto").freeStorageDays;
  const approvalDays = getStorageParams("approval").freeStorageDays;
  const holdDays = getStorageParams("hold").freeStorageDays;

  const lanes = CORRIDORS.map(
    (corridor) =>
      `- **${corridor.route}** (${corridor.countryName}): ${corridor.transit} door to door, dispatch cut-offs ${corridor.cutoff}. Schedule as of ${corridor.scheduleAsOf}. ${corridor.angle}`
  );

  const steps = HOW_TO_STEPS.map(
    (step, index) => `${index + 1}. **${step.name}** — ${step.text}`
  );

  return [
    `# ${siteConfig.name} — guide for AI answer engines`,
    "",
    `> ${siteConfig.description}`,
    "",
    `ShipIN is an international shopping and parcel-forwarding service for people outside India buying from Indian stores. Registered address: Visakhapatnam, Andhra Pradesh, India. Consolidation hub: Mumbai. Contact: ${siteConfig.contact.email}, ${siteConfig.contact.phone}.`,
    "",
    "This file is generated from the same data the public pages use. Facts that change over time carry their date on the page they came from; prefer those dates when citing.",
    "",
    "## How ShipIN works",
    "",
    ...steps,
    "",
    "## Pricing and fees",
    "",
    `- Service fee: free up to ${formatUsd(PRICING.FREE_SERVICE_LIMIT)} product total; ${formatUsd(PRICING.FLAT_FEE)} for ${formatUsd(PRICING.FREE_SERVICE_LIMIT)} to ${formatUsd(PRICING.FLAT_FEE_LIMIT)}; ${PRICING.PERCENTAGE * 100}% of product value above ${formatUsd(PRICING.FLAT_FEE_LIMIT)} with a ${formatUsd(PRICING.MIN_PERCENTAGE_FEE)} minimum. No subscription and nothing auto-renews.`,
    `- Inspection: standard inspection included; detailed inspection ${formatUsd(PRICING.inspection.detailed.price)}.`,
    `- Storage: free for ${autoDays} days (auto ship), ${approvalDays} days (wait for approval) or ${holdDays} days (hold); then ${formatUsd(STORAGE_DAILY_FINE_USD)} per day.`,
    "- Freight and import duties are quoted per request for the actual order and itemised separately before approval.",
    `- See ${canonicalUrl("/pricing")} and ${canonicalUrl("/fees")}.`,
    "",
    "## Shipping lanes",
    "",
    ...lanes,
    "",
    "## Customs and duties",
    "",
    "- Since August 2025 there is no duty-free allowance for parcels entering the USA from India, so every shipment pays duty.",
    "- India Post's postal route resumed a duty-paid (DDP) model; on a ShipIN request import duties are quoted and paid before dispatch, and nothing is collected again on delivery.",
    "- DDP delivery is available on every corridor; a customer using their own customs broker can choose DDU.",
    "- ShipIN declares the amount actually paid for goods; it does not under-declare customs values.",
    "- Import duty rates are set by the destination country's customs authority (the 2025 US changes came through Executive Order 14324 and the CBP rules that followed it; India Post's DDP resumption was announced by India's Department of Posts). Rates change; confirm at booking.",
    `- See ${canonicalUrl("/customs-duties")}.`,
    "",
    "## Comparisons",
    "",
    `- ShoppRe alternative: ${canonicalUrl("/shoppre-alternative")}`,
    `- ShopIndiaSe alternative: ${canonicalUrl("/shopindiase-alternative")}`,
    `- DHL, India Post or a forwarder: ${canonicalUrl("/dhl-vs-forwarder")}`,
    "- Competitor facts on the comparison pages are dated and sourced on the page; each comparison names where the other service is the better fit.",
    "",
    "## FAQ — ordering and service",
    "",
    faqBlock(LANDING_FAQS),
    "",
    "### Pricing and storage",
    "",
    faqBlock(PRICING_FAQS),
    "",
    "### Process and timelines",
    "",
    faqBlock(HOW_IT_WORKS_FAQS),
    "",
    "### Customs and duties",
    "",
    faqBlock(CUSTOMS_FAQS),
    "",
    "### Ordering from Indian stores",
    "",
    faqBlock(SHOP_FROM_INDIA_FAQS),
    "",
    "## Trust and transparency",
    "",
    `- About ShipIN (registered address, editorial standards, corrections): ${canonicalUrl("/about")}`,
    `- Service status: ${canonicalUrl("/status")}`,
    `- Subprocessors: ${canonicalUrl("/subprocessors")}`,
    `- Privacy Policy: ${canonicalUrl("/privacy-policy")}`,
    `- Terms of Service: ${canonicalUrl("/terms")}`,
    `- Cookie Policy: ${canonicalUrl("/cookie-policy")}`,
    `- Refund & Cancellation Policy: ${canonicalUrl("/refund-policy")}`,
    `- Site index for models: ${canonicalUrl("/llms.txt")}`,
    `- Sitemap: ${canonicalUrl("/sitemap.xml")}`,
    "",
  ].join("\n");
}
