import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";

/**
 * OpenNext configuration for the Cloudflare deployment.
 *
 * The incremental cache is backed by the dedicated R2 bucket
 * `shipin-opennext-cache` (binding NEXT_INC_CACHE_R2_BUCKET in
 * wrangler.jsonc) — NOT the application bucket that holds customer files.
 * With the cache bound, prerendered pages are served from R2 instead of
 * re-rendered per request (the "dummy" cache treated every request as a
 * miss, which was correct for the smoke and wasteful for real traffic).
 */
export default defineCloudflareConfig({
  incrementalCache: r2IncrementalCache,
});
