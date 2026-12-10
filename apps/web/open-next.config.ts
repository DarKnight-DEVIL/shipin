import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/**
 * Minimal OpenNext configuration for the Cloudflare Workers spike.
 *
 * Deliberately no incremental cache binding yet: the default (no cache)
 * behaves like every request being cache-miss, which is correct for the
 * platform pages ShipIN serves and avoids a KV/R2 dependency before the
 * runtime smoke test passes. A duration-type cache backed by R2 (which
 * ShipIN already has) is the follow-up once the runtime is green.
 */
export default defineCloudflareConfig();
