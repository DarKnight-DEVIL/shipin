/**
 * Origin that serves the app when NEXT_PUBLIC_APP_URL is not configured.
 *
 * No domain is owned yet, so the Workers host is the canonical origin. A build
 * used to fall back to `https://shipin.co`, which is a third-party parked domain
 * (410 Gone), so every sitemap entry, canonical and OG URL pointed at a host we
 * do not control. Set NEXT_PUBLIC_APP_URL to the real domain when one exists.
 * Keep this in step with DEPLOYMENT.md → Domains and origins;
 * `npm run check:authorized-domains` reads this constant.
 */
export const SITE_URL_FALLBACK =
  "https://shipin-web.contact-shipin.workers.dev";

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
  // No domain is owned yet, so this must not point at one: `support@shipin.co`
  // was here before and reached nobody — shipin.co is a parked domain (410 Gone
  // from a Sedo address), so every support, licensing and unsubscribe path in
  // the product mailed into a mailbox we do not control. Replace this with the
  // real address if a branded domain is bought. Every call site reads
  // `SITE_CONFIG.supportEmail` via `siteConfig.contact.email`; the literals that
  // used to be scattered through the pages are gone.
  supportEmail: "contact.shipin@gmail.com",
  social: {
    twitter: "https://twitter.com/shipin",
    github: "https://github.com/shipin",
  },
} as const;
