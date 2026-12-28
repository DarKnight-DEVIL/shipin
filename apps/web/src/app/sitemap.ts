import type { MetadataRoute } from "next";
import { siteConfig } from "@/config/site";
import { INDEXABLE_ROUTES, type IndexableRoute } from "@/config/seo";

type ChangeFrequency =
  "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";

/**
 * Crawl hints per public route. The list itself lives in `@/config/seo` so the
 * sitemap cannot advertise a URL the proxy marks `noindex` - that mismatch is
 * reported by Search Console as "Excluded by noindex tag" for URLs the sitemap
 * keeps submitting.
 */
const ROUTE_META: Record<
  IndexableRoute,
  { changeFrequency: ChangeFrequency; priority: number; lastModified: string }
> = {
  "/": { changeFrequency: "weekly", priority: 1, lastModified: "2026-11-01" },
  "/about": {
    changeFrequency: "monthly",
    priority: 0.6,
    // Created 2026-12-28 as the trust/about page.
    lastModified: "2026-12-28",
  },
  "/faq": {
    changeFrequency: "weekly",
    priority: 0.8,
    lastModified: "2026-12-28",
  },

  "/track": {
    changeFrequency: "weekly",
    priority: 0.8,
    lastModified: "2026-11-01",
  },
  "/privacy-policy": {
    changeFrequency: "monthly",
    priority: 0.7,
    // 2026-11-25: sub-processor list edited when the error-reporting SDK was
    // removed (same edit as /cookie-policy).
    lastModified: "2026-11-25",
  },
  "/terms": {
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-12-09",
  },
  "/disclaimer": {
    changeFrequency: "monthly",
    priority: 0.5,
    lastModified: "2026-12-09",
  },
  "/acceptable-use": {
    changeFrequency: "monthly",
    priority: 0.5,
    lastModified: "2026-12-09",
  },
  "/refund-policy": {
    changeFrequency: "monthly",
    priority: 0.6,
    lastModified: "2026-11-20",
  },
  "/cookie-policy": {
    changeFrequency: "monthly",
    priority: 0.6,
    // 2026-11-25: the sub-processor table lost a row in the same edit.
    lastModified: "2026-11-25",
  },
  "/licences": {
    changeFrequency: "yearly",
    priority: 0.4,
    lastModified: "2026-11-20",
  },
  "/subprocessors": {
    changeFrequency: "monthly",
    priority: 0.6,
    lastModified: "2026-12-03",
  },
  "/status": {
    changeFrequency: "daily",
    priority: 0.4,
    lastModified: "2026-12-15",
  },
  "/accessibility": {
    changeFrequency: "monthly",
    priority: 0.5,
    lastModified: "2026-12-06",
  },
  "/dhl-vs-forwarder": {
    changeFrequency: "monthly",
    priority: 0.8,
    lastModified: "2026-12-04",
  },
  "/customs-duties": {
    changeFrequency: "monthly",
    priority: 0.8,
    lastModified: "2026-12-04",
  },
  "/pricing": {
    changeFrequency: "monthly",
    priority: 0.9,
    lastModified: "2026-12-04",
  },
  "/calculator": {
    changeFrequency: "monthly",
    priority: 0.9,
    lastModified: "2026-12-04",
  },
  "/shoppre-alternative": {
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-12-04",
  },
  "/shop-from-india": {
    changeFrequency: "monthly",
    priority: 0.8,
    lastModified: "2026-12-04",
  },
  "/inspection": {
    changeFrequency: "monthly",
    priority: 0.8,
    lastModified: "2026-12-04",
  },
  "/how-it-works": {
    changeFrequency: "monthly",
    priority: 0.8,
    lastModified: "2026-12-04",
  },
  "/fees": {
    changeFrequency: "monthly",
    priority: 0.8,
    lastModified: "2026-12-04",
  },
  "/shopindiase-alternative": {
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-12-04",
  },
  "/ship-from-india-to-uk": {
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-12-04",
  },
  "/ship-from-india-to-uae": {
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-12-04",
  },
  "/ship-from-india-to-singapore": {
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-12-04",
  },
  "/ship-from-india-to-germany": {
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-12-04",
  },
  "/ship-from-india-to-usa": {
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-12-04",
  },
  "/ship-from-india-to-canada": {
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-12-04",
  },
};

/**
 * `lastModified` is a fixed per-route date, bumped when that page's content
 * changes. `new Date()` stamped every build, so every deploy claimed all four
 * pages had changed - noise, and crawlers discount lastmod values that move
 * without content changes.
 */

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteConfig.url;

  // Private pages (`/login`, `/requests`, `/wallet`, `/addresses`, `/settings`,
  // `/notifications`, `/support`) are deliberately absent: the proxy and their
  // metadata both mark them `noindex`; the admin area is gated by its layout,
  // not by a robots.txt entry.
  return INDEXABLE_ROUTES.map((route) => ({
    url: `${base}${route}`,
    ...ROUTE_META[route],
    lastModified: new Date(`${ROUTE_META[route].lastModified}T00:00:00.000Z`),
  }));
}
