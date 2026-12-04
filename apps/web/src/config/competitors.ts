/**
 * Facts for the public comparison pages.
 *
 * Every competitor claim carries the page it came from and the date the page
 * was read, and every ShipIN claim is derived from the code that charges or
 * operates (`PRICING`, `warehousePolicy`) rather than typed as copy. This repo
 * has already had to remove invented marketing numbers once; a comparison
 * table is the last place to reintroduce them.
 *
 * `competitors.test.ts` fails if a row loses its source, if a source is not
 * http(s), or if the fee and storage rows stop matching the config.
 */

import { PRICING } from "@/config/pricing";
import { formatUsd } from "@/config/serviceBands";
import {
  getStorageParams,
  STORAGE_DAILY_FINE_USD,
} from "@/features/requests/services/warehousePolicy";

/** The day the competitor pages below were read, not the day they changed. */
export const COMPETITORS_CHECKED_ON = "2026-12-04";

const AUTO_DAYS = getStorageParams("auto").freeStorageDays;
const APPROVAL_DAYS = getStorageParams("approval").freeStorageDays;
const HOLD_DAYS = getStorageParams("hold").freeStorageDays;

/** ShipIN's side of the table, built from the configuration that bills. */
export const OUR_TERMS = {
  howYouBuy:
    "Buy-for-me: you send product links, we buy from the Indian store, receive the parcel in Mumbai, inspect it and forward it. No Indian card, UPI or local address needed.",
  payment:
    "PayPal or ShipIN wallet balance. Nothing is charged before you approve the itemised quote.",
  serviceFee: `Free up to ${formatUsd(PRICING.FREE_SERVICE_LIMIT)} of products; ${formatUsd(PRICING.FLAT_FEE)} up to ${formatUsd(PRICING.FLAT_FEE_LIMIT)}; ${PRICING.PERCENTAGE * 100}% of product value above that (${formatUsd(PRICING.MIN_PERCENTAGE_FEE)} minimum). Above ${formatUsd(PRICING.PERCENTAGE_LIMIT)} we quote by hand.`,
  membership:
    "No subscription and no membership tier: pay per request, nothing auto-renews.",
  storage: `${AUTO_DAYS} days free with auto-ship, ${APPROVAL_DAYS} with approval, ${HOLD_DAYS} with hold; then ${formatUsd(STORAGE_DAILY_FINE_USD)} per day.`,
  inspection: `Standard inspection included; detailed inspection ${formatUsd(PRICING.inspection.detailed.price)} with photos before dispatch.`,
  consolidation:
    "Orders from different stores are packed under one manifest; repacking cuts volumetric weight.",
  duties:
    "Duties are itemised in the quote before dispatch — DDP on every published corridor, or DDU with your own broker.",
  destinations:
    "Six published corridors from Mumbai (London, Dubai, Singapore, Berlin, New York, Toronto), each with its own transit and cut-off days.",
  tracking:
    "Public tracking by tracking ID, with the shipment shown at customs while clearance runs.",
  support:
    "Email and WhatsApp with the Mumbai team, plus tickets inside the account.",
} as const;

export interface ComparisonRow {
  topic: string;
  /** What the competitor publishes about this topic. */
  theirs: string;
  /** ShipIN's position, derived from config. */
  ours: string;
  /** One of the profile's `sources`, so every claim is checkable. */
  source: string;
}

export interface CompetitorProfile {
  slug: "shoppre" | "shopindiase";
  name: string;
  siteUrl: string;
  headline: string;
  rows: ComparisonRow[];
  /** Where the competitor is genuinely the better fit. */
  whereTheyWin: string[];
  sources: { label: string; url: string }[];
}

const SHOPPRE_SOURCES = {
  howItWorks: "https://www.shoppre.com/how-it-works",
  pricing: "https://www.shoppre.com/pricing",
  consolidation: "https://www.shoppre.com/consolidation-service",
  forwarding:
    "https://www.shoppre.com/international-parcel-forwarding-india-online-shopping",
  reviews: "https://www.trustpilot.com/review/www.shoppre.com",
} as const;

const SHOPINDIASE_SOURCES = {
  home: "https://www.shopindiase.com/",
  plans: "https://www.shopindiase.com/plans-pricing",
  charges: "https://www.shopindiase.com/services-and-charges",
  calculator: "https://www.shopindiase.com/shipping-calculator",
  shippingPolicy: "https://www.shopindiase.com/shipping-policy",
} as const;

export const COMPETITOR_PROFILES: Record<
  CompetitorProfile["slug"],
  CompetitorProfile
> = {
  shoppre: {
    slug: "shoppre",
    name: "ShoppRe",
    siteUrl: "https://www.shoppre.com",
    headline:
      "A forwarder-first service: you buy on Indian sites and ship to a virtual Indian address, with a paid Personal Shopper when your card does not work.",
    rows: [
      {
        topic: "How you buy",
        theirs:
          "Forwarder-first. You shop on Indian sites yourself and use a free virtual Indian address and personal locker; a Personal Shopper buys on your behalf if your card fails.",
        ours: OUR_TERMS.howYouBuy,
        source: SHOPPRE_SOURCES.howItWorks,
      },
      {
        topic: "What you pay them",
        theirs:
          "Personal Shopper service is 7% of the item value or ₹200, whichever is higher. The Premium membership is ₹3,999 a year (₹2,999 half-yearly) and adds free consolidation and shipping discounts.",
        ours: OUR_TERMS.serviceFee,
        source: SHOPPRE_SOURCES.pricing,
      },
      {
        topic: "Membership",
        theirs: "Paid annual or half-yearly membership for discounts.",
        ours: OUR_TERMS.membership,
        source: SHOPPRE_SOURCES.pricing,
      },
      {
        topic: "Free storage",
        theirs: "20 days of free storage in a personal locker.",
        ours: OUR_TERMS.storage,
        source: SHOPPRE_SOURCES.howItWorks,
      },
      {
        topic: "Inspection",
        theirs:
          "Not documented on the pages checked (how it works, pricing, consolidation, forwarding) as of the date below.",
        ours: OUR_TERMS.inspection,
        source: SHOPPRE_SOURCES.howItWorks,
      },
      {
        topic: "Consolidation",
        theirs:
          "Consolidation of multiple purchases and free repacking of individual parcels to reduce volumetric weight.",
        ours: OUR_TERMS.consolidation,
        source: SHOPPRE_SOURCES.consolidation,
      },
      {
        topic: "Duties",
        theirs:
          "Customs and shipping charges are invoiced around dispatch; public reviews report unexpected invoice line items and ask for HS-code explanations.",
        ours: OUR_TERMS.duties,
        source: SHOPPRE_SOURCES.reviews,
      },
      {
        topic: "Destinations",
        theirs:
          "Advertises 220–265 countries, with DHL, DTDC and other carriers.",
        ours: OUR_TERMS.destinations,
        source: SHOPPRE_SOURCES.forwarding,
      },
      {
        topic: "Cost calculator",
        theirs:
          "Public country-and-weight shipping calculator on the pricing page.",
        ours: "Public calculator for our own fees; freight and duty stay in the itemised quote.",
        source: SHOPPRE_SOURCES.pricing,
      },
      {
        topic: "Tracking",
        theirs: "Shipment tracking once the parcel is dispatched.",
        ours: OUR_TERMS.tracking,
        source: SHOPPRE_SOURCES.howItWorks,
      },
    ],
    whereTheyWin: [
      "Lane breadth: they advertise 220–265 destinations, where ShipIN publishes six corridors.",
      "An annual membership with shipping discounts suits high-volume shoppers who consolidate every month.",
      "A far larger public review history, which matters if social proof is your deciding factor.",
    ],
    sources: [
      { label: "How it works", url: SHOPPRE_SOURCES.howItWorks },
      { label: "Pricing and membership", url: SHOPPRE_SOURCES.pricing },
      {
        label: "Consolidation and repacking",
        url: SHOPPRE_SOURCES.consolidation,
      },
      { label: "Parcel forwarding", url: SHOPPRE_SOURCES.forwarding },
      { label: "Trustpilot reviews", url: SHOPPRE_SOURCES.reviews },
    ],
  },
  shopindiase: {
    slug: "shopindiase",
    name: "ShopIndiaSe",
    siteUrl: "https://www.shopindiase.com",
    headline:
      "A forwarder-first service with tiered memberships, a no-volumetric Standard rate and a menu of paid add-ons.",
    rows: [
      {
        topic: "How you buy",
        theirs:
          "Forwarder-first. You shop on Indian sites and use a free virtual Indian address and locker in Chennai; a Shopping Assistant costs ₹249 per package plus 4% of item value when your card fails.",
        ours: OUR_TERMS.howYouBuy,
        source: SHOPINDIASE_SOURCES.charges,
      },
      {
        topic: "What you pay them",
        theirs:
          "Basic is free; Gold is ₹499 for two months; Platinum is ₹4,999 a year. The minimum service charge is ₹500, plus the add-ons below.",
        ours: OUR_TERMS.serviceFee,
        source: SHOPINDIASE_SOURCES.plans,
      },
      {
        topic: "Membership",
        theirs:
          "Tiered plans (Basic, Gold, Platinum) that change storage, photos and return terms.",
        ours: OUR_TERMS.membership,
        source: SHOPINDIASE_SOURCES.plans,
      },
      {
        topic: "Free storage",
        theirs:
          "20 days on Basic, 30 days on Gold; ₹80 per day after the free window.",
        ours: OUR_TERMS.storage,
        source: SHOPINDIASE_SOURCES.plans,
      },
      {
        topic: "Weight rule",
        theirs:
          "Standard shipping bills actual weight only, with no volumetric charge.",
        ours: "Freight is quoted per destination; repacking reduces volumetric weight before the quote is issued.",
        source: SHOPINDIASE_SOURCES.home,
      },
      {
        topic: "Add-on services",
        theirs:
          "Package-opening video ₹100, free return service, seller verification, tailoring and group shopping.",
        ours: OUR_TERMS.inspection,
        source: SHOPINDIASE_SOURCES.charges,
      },
      {
        topic: "Duties",
        theirs: "A DDP option is offered to popular countries.",
        ours: OUR_TERMS.duties,
        source: SHOPINDIASE_SOURCES.home,
      },
      {
        topic: "Destinations",
        theirs: "220+ countries through India Post, DHL and FedEx.",
        ours: OUR_TERMS.destinations,
        source: SHOPINDIASE_SOURCES.shippingPolicy,
      },
      {
        topic: "Cost calculator",
        theirs:
          "Public calculator with Standard and Express estimates for a country and weight.",
        ours: "Public calculator for our own fees; freight and duty stay in the itemised quote.",
        source: SHOPINDIASE_SOURCES.calculator,
      },
    ],
    whereTheyWin: [
      "No-volumetric Standard pricing is simple to compare against and attractive for light, bulky goods.",
      "A wider add-on menu (opening video, returns, tailoring, group shipping) than ShipIN offers today.",
      "Membership tiers and a DDP option to popular countries give repeat shoppers a reason to stay.",
    ],
    sources: [
      { label: "Home page", url: SHOPINDIASE_SOURCES.home },
      { label: "Plans and pricing", url: SHOPINDIASE_SOURCES.plans },
      { label: "Services and charges", url: SHOPINDIASE_SOURCES.charges },
      { label: "Shipping calculator", url: SHOPINDIASE_SOURCES.calculator },
      { label: "Shipping policy", url: SHOPINDIASE_SOURCES.shippingPolicy },
    ],
  },
};
