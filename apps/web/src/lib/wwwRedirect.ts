/**
 * Redirect the `www.` host to the canonical apex domain.
 *
 * `www.ship-in.tech` is attached to the same Worker as `ship-in.tech` in
 * `wrangler.jsonc`, so Cloudflare serves its DNS record and certificate. The
 * redirect runs in the Worker entry before Sentry or Next.js, with 308 so that
 * methods and bodies are preserved for every path, including `/api/*`.
 */

export const CANONICAL_HOST = "ship-in.tech";
export const WWW_HOST = "www.ship-in.tech";

/** A 308 to the apex for a `www.` request, or null for every other host. */
export function canonicalWwwRedirect(request: Request): Response | null {
  const url = new URL(request.url);
  if (url.hostname.toLowerCase() !== WWW_HOST) return null;

  url.protocol = "https:";
  url.hostname = CANONICAL_HOST;

  return Response.redirect(url.toString(), 308);
}
