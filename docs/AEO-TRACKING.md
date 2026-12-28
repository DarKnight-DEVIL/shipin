# AEO / GEO / AI-Search Visibility Tracking

ShipIN optimises for both classic search and answer engines (Google AI
Overviews, Perplexity, ChatGPT). This page is the standing record of how we
measure that visibility over time. It is a monthly operating task, not a one-off
audit.

**Purpose.** Track whether ShipIN is mentioned, and how often its pages are
cited, by answer engines when a buyer asks a realistic question. A rising
mention rate and citation share is the leading indicator that the AEO/GEO work
is paying off; a flat one is not.

**Principle.** We do not optimise for the algorithm. We build clear,
structured, genuinely useful answer pages (corridor guides, the FAQ, how-it-
works, customs-duties) and measure whether engines surface them. See
`docs/COMPLIANCE-WEB.md` for the content rules (no keyword stuffing, no
robotic chunking, E-E-A-T sourcing).

## Fixed prompt set

Run the same prompts every month so the numbers are comparable. Change the
set only with a dated note below.

| # | Prompt (type into each engine, no login, no personal data) |
|---|---|
| 1 | Best online proxy buyer and parcel forwarding from India |
| 2 | How to ship from Amazon.in to the UK |
| 3 | How to ship from Flipkart to the USA |
| 4 | Buy from an Indian store that won't ship abroad |
| 5 | Can I order from Meesho or Myntra and have it delivered to Canada |
| 6 | How much does it cost to forward a parcel from India to the UAE |
| 7 | Which is cheaper, DHL, India Post, or a forwarder for shipping from India |
| 8 | Import duty on a package from India to Germany |
| 9 | How long does a shipment from India to Singapore take |
| 10 | Forwarder that inspects parcels before they ship |
| 11 | Is there a free duty-free allowance for packages from India to the US in 2026 |
| 12 | Consolidate orders from multiple Indian stores into one shipment |
| 13 | ShipIN vs ShoppRe for international shipping from India |
| 14 | Do I need an Indian bank account to buy from Indian websites |
| 15 | Best forwarder for sending goods from India to Europe |

## Monthly record

For each month, record a row. Keep the file current; add a new table row at the
top.

| Month | Prompt | Engine | Mentioned (Y/N) | Pages cited | Share of citations | Notes |
|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |

**How to measure.**

- **Mentioned (Y/N).** Did the engine's answer name "ShipIN" or link to
  `shipin-web.contact-shipin.workers.dev` (or the custom domain once owned)?
- **Pages cited.** Which of our URLs appeared in the answer or source list.
- **Share of citations.** Of the URLs the engine cited, the fraction that are
  ours. A mention with no citation counts as a weak mention.
- **Engines.** Run each prompt in Google (watch for an AI Overview),
  Perplexity, and ChatGPT. If an engine refuses or rate-limits a prompt, note
  it rather than leaving a blank cell.

**Rules.**

- No prompt may be answered with personal data, login, or a live request.
- Record the engine's actual output (screenshot or copy) next to the row so a
  later reviewer can verify the mention.
- A drop is a signal, not a failure: note the likely cause (a page changed, a
  competitor improved, the engine reindexed).
- Prompt-set changes are dated here and in this file's edit history.

## Google Search Console

- The workers.dev subdomain is fine for staging; a custom domain builds a much
  stronger brand entity. Once a custom domain is attached, verify the **domain**
  property in GSC (not just the subdomain) so crawl, index and AI-Overview
  eligibility are measured on the real host.
- `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` + the HTML-file method are already wired
  in the root layout and `public/`. Set the value per deployment.
- Watch the "Excluded by noindex" and "Crawled - currently not indexed" reports
  monthly; the sitemap/robots/proxy trio is the thing that keeps those clean.

## Related

- `docs/COMPLIANCE-WEB.md` - the four web liabilities and content rules.
- `src/app/robots.ts`, `src/app/sitemap.ts`, `src/app/llms.txt` - the crawl
  surface.
- `src/config/seo.ts` - `INDEXABLE_ROUTES`, the single source for sitemap +
  proxy + robots agreement.
