/**
 * Runtime detection, shared by code compiled for both Node and edge.
 *
 * The check is the one Cloudflare itself recommends: under workerd,
 * `navigator.userAgent` is the literal string "Cloudflare-Workers".
 * Kept dependency-free so instrumentation.ts can import it without pulling
 * the Firebase Admin SDK into the edge bundle.
 */
export function isCloudflareWorkers(): boolean {
  return (
    typeof navigator !== "undefined" &&
    navigator.userAgent === "Cloudflare-Workers"
  );
}
