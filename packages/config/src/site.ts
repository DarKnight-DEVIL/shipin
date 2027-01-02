/**
 * Origin that serves the app when NEXT_PUBLIC_APP_URL is not configured.
 *
 * `https://ship-in.tech` is the production custom domain, served by the
 * `shipin-web` Worker. A build without NEXT_PUBLIC_APP_URL must still emit
 * canonicals and a sitemap on our own origin. Keep this in step with
 * DEPLOYMENT.md → Domains and origins; `npm run check:authorized-domains`
 * reads this constant.
 */
export const SITE_URL_FALLBACK = "https://ship-in.tech";

/**
 * Canonical origin for metadata, sitemap and OG URLs.
 *
 * Trailing slashes and any path are dropped so callers can append `/route`; an
 * unparseable value falls back instead of throwing during a build.
 */
export function resolveSiteUrl(configured: string | undefined): string {
  const trimmed = configured?.trim();
  if (!trimmed) return SITE_URL_FALLBACK;

  try {
    return new URL(trimmed).origin;
  } catch {
    return SITE_URL_FALLBACK;
  }
}

export const SITE_CONFIG = {
  name: "ShipIN",
  description: "International Shopping Forwarding Platform",
  // Canonical origin: NEXT_PUBLIC_APP_URL when set (local dev, previews, and any
  // deployment that configures it), else SITE_URL_FALLBACK.
  url: resolveSiteUrl(process.env.NEXT_PUBLIC_APP_URL),
  // The support mailbox stays on Gmail until a `support@ship-in.tech` inbox is
  // set up and monitored. `support@shipin.co` was here before and reached
  // nobody — shipin.co is a parked domain (410 Gone from a Sedo address), so
  // every support, licensing and unsubscribe path in the product mailed into a
  // mailbox we do not control. Every call site reads `SITE_CONFIG.supportEmail`
  // via `siteConfig.contact.email`; the literals that used to be scattered
  // through the pages are gone.
  supportEmail: "contact.shipin@gmail.com",
  social: {
    twitter: "https://twitter.com/shipin",
    github: "https://github.com/shipin",
  },
} as const;
