import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/**
 * OpenNext configuration for the Cloudflare Workers spike.
 *
 * `incrementalCache: "dummy"` is the documented no-binding cache: prerendered
 * HTML is served through the cache layer, and the first smoke runs (local
 * Windows and Linux CI) returned 500 on every HTML page while static assets
 * served fine - the unbound cache is the leading suspect. The dummy
 * implementation treats every entry as a cache miss, which is correct for the
 * smoke test. An R2-backed cache (ShipIN already runs R2) is the follow-up
 * once the runtime is green.
 */
export default defineCloudflareConfig({
  incrementalCache: "dummy",
});
