import { SITE_CONFIG } from "@shipin/config";

/**
 * Site-wide configuration constants.
 *
 * Brand name, description and the support address come from `@shipin/config`
 * so the app and the shared workspace packages cannot drift apart.
 *
 * The canonical URL is `NEXT_PUBLIC_APP_URL` at build time, falling back to the
 * host that currently serves the app (`https://shipin-web.contact-shipin.workers.dev`). It used
 * to be hardcoded to `https://shipin.co`, which answers 410 Gone — so every
 * sitemap entry, canonical link and OG image URL pointed at a dead domain.
 * `@shipin/config` owns the value; this file only re-exports it so app code has
 * one import site.
 */

export const siteConfig = {
  name: SITE_CONFIG.name,
  description: SITE_CONFIG.description,
  url: SITE_CONFIG.url,
  // PNG: social platforms (Facebook, LinkedIn, X, WhatsApp, Slack) do not
  // render SVG preview images, so the raster version is the shareable one.
  ogImage: "/og-image.png",
  twitterHandle: "@shipin",
  contact: {
    email: SITE_CONFIG.supportEmail,
    // Registered contact address, matching the policy pages; the consolidation
    // hub is in Mumbai and is referred to as the hub, not the registered office.
    address: "ShipIN, Visakhapatnam, Andhra Pradesh, India",
    phone: "+91 9356609154",
  },
  // Social profiles used by the Organization JSON-LD (`sameAs`). Values come
  // from @shipin/config so the app and shared workspace cannot drift; a profile
  // that is dead or unused should be removed here, not left pointing nowhere.
  social: SITE_CONFIG.social,
} as const;

export type SiteConfig = typeof siteConfig;
