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
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/"],
    },
    sitemap: `${siteConfig.url}/sitemap.xml`,
  };
}
