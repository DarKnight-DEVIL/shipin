import type { MetadataRoute } from "next";
import { siteConfig } from "@/config/site";

/*
 * Crawl control only, never access control.
 *
 * robots.txt is a public file: anything listed here, allowed or disallowed, is
 * a signpost telling scanners the path exists. `/admin/` used to be listed, on
 * the assumption that keeping it out of the index kept it safe. It never did -
 * the real gate is the server-side page session and Firestore role check in
 * `app/admin/layout`, and every admin API requires an admin token. The pages are
 * also noindex via the default `X-Robots-Tag`, so a crawler that reaches one is
 * told not to index it without this file naming it first.
 */
/**
 * AI crawlers and answer engines are allowed explicitly, with the same rules
 * as everything else: the public pages are meant to be read and cited, while
 * `/api/` stays out. Listing them by name (in addition to `*`) is the
 * unambiguous signal AI-search crawlers look for before indexing a site.
 */
const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/"],
      },
      ...AI_CRAWLERS.map((userAgent) => ({
        userAgent,
        allow: "/",
        disallow: ["/api/"],
      })),
    ],
    sitemap: `${siteConfig.url}/sitemap.xml`,
  };
}
