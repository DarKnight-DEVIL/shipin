import { buildLlmsFullTxt } from "@/lib/seo/llmsFullTxt";

/**
 * `/llms-full.txt` — the long-form plain-text guide for language models and
 * answer engines, alongside the concise `/llms.txt` index.
 *
 * Generated from the same configuration modules the pages render from, so a
 * quoted fee, lane or policy cannot drift from the site.
 */
export const dynamic = "force-static";

export function GET() {
  return new Response(buildLlmsFullTxt(), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
}
