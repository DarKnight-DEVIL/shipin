# Web compliance: the four liabilities we run against

Four rulings and rule-makings in the last three years have turned ordinary
website choices into money: a font fetched from Google, a chatbot that
improvised a policy, invented customer reviews, and a site a screen reader
cannot use. This file records what each one is, what this repo does about it,
and what to do before touching the relevant surface again.

Status reviewed **2026-12-06**. This is an engineering record, not legal advice:
where a claim needs a lawyer (whether a specific marketing line is substantiated,
whether a review programme is lawful), it says so.

---

## 1. Google Fonts — LG München I, 3 O 17493/20 (20 January 2022)

**The ruling.** A website that loaded fonts from `fonts.googleapis.com`
transmitted the visitor's IP address to Google without a GDPR legal basis. The
court awarded damages and ordered it stopped. The point was not the font — it
was that the visitor's IP reached Google because of a website's design choice,
with no consent and no necessity.

**What this repo does.**
- Fonts are self-hosted: `next/font/google` downloads the files at build time
  and serves them from the app's own origin. No runtime request to Google.
- The `<link rel="preconnect">` hints to `fonts.googleapis.com`,
  `fonts.gstatic.com` and `www.gstatic.com` were **removed from
  `src/app/layout.tsx`** on 2026-12-06. A preconnect opens a connection and
  hands Google the IP — it would have kept the ruling's fact pattern alive even
  with self-hosted files. Only the PayPal hint remains, and only because
  checkout genuinely needs that origin.
- The Content-Security-Policy (`src/lib/securityHeaders.ts`) no longer lists
  `fonts.googleapis.com` in `style-src`/`connect-src` or `fonts.gstatic.com` in
  `font-src`. `font-src` is now `'self'` only, in all three policies.
- `src/lib/securityHeaders.test.ts` fails if a Google font origin comes back.

**Before you add a font, icon set or CSS framework from a CDN.** Do not.
Self-host it (in this codebase: `next/font`, or a package import). If a genuine
exception is needed, it needs a consent story first — ask before shipping.

**Terms that are fine:** fonts served from our own origin, including
`next/font/google` (the download happens on the build machine, not in the
visitor's browser).

---

## 2. Public statements are binding — Moffatt v. Air Canada, 2024 BCCRT 149

**The ruling.** Air Canada's website chatbot told a grieving passenger he could
apply for a bereavement discount after booking and claim it retroactively. That
was not the real policy. The tribunal held the airline responsible for what its
chatbot said and ordered it to pay: a company is answerable for the information
it publishes, including from an automated agent.

**What this repo does.**
- **There is no chatbot, AI assistant, or generated answer surface in this
  product.** `grep -ri "chatbot\|openai\|intercom" src/` returns nothing. The
  risk is therefore latent, not live.
- Policy answers come from static pages with an owner and a revision date
  (`/refund-policy`, `/terms`, `/policies`-linked pages), not from generated
  text.
- **AEO/GEO/AI-search optimisation is done at the content layer, not by
  generating answers.** Structured data (Organization, WebSite, Service,
  FAQPage, HowTo, Breadcrumb), the `llms.txt` guide, and the crawl surface
  (`robots.txt`, `sitemap.xml`, `INDEXABLE_ROUTES`) are the optimisation.
  Visibility is measured monthly in `docs/AEO-TRACKING.md` with a fixed set of
  buyer prompts - we never write text "solely for bots" and never stuff
  keywords, per the AI-optimisation rules below.

**Before you add any conversational or generated-answer surface.** All of the
following, in the same PR, or the surface does not ship:

1. Every answer is grounded in a stored, human-owned source (a policy document,
   a Firestore record) and cites it, with a link.
2. The UI carries a visible line that it is automated and that the linked
   policy is authoritative.
3. There is a one-click path to a human (contact.shipin@gmail.com) shown with every
   answer.
4. Risky intents — refunds, deadlines, legal outcomes, amounts — either refuse
   and escalate, or answer strictly from the stored record. Never from model
   recall.
5. Questions and answers are logged so a statement a customer relied on can be
   found later. A binding statement you cannot reconstruct is unwinnable.

---

## 3. Fake reviews — FTC Rule on Consumer Reviews and Testimonials (16 CFR
Part 465, in force 21 October 2024)

**The rule.** Creating or buying reviews from people who do not exist, using
company insiders, suppressing negative reviews ("review gating"), or presenting
incentivised reviews without disclosure are prohibited practices. Civil
penalties run to roughly **$53,088 per violation**, and each fake review can be
counted separately.

**What this repo does.**
- **There are no reviews, ratings, testimonials or "trusted by N customers"
  claims.** The only artefact was an unused "infinite testimonials marquee"
  stylesheet block, which was removed on 2026-12-06 with a comment pointing
  here. **Update 2026-12-09: the owner plans to add testimonials**, so the
  checklist below is now an active precondition, not a dormant note - do not
  ship a testimonials section until each line is satisfiable, and disclose
  any material connection next to the quote.
- No star-rating markup, no `Review`/`AggregateRating` structured data is
  emitted — `src/lib/seo/structuredData.ts` has no review schema.

**Before you add social proof of any kind.**
1. Every quote, name, logo and rating must come from a real customer with a
   record (order id, consent to publish), stored so it can be produced.
2. No invented personas, no stock-photo "customers", no AI-written praise.
3. Negative reviews are not hidden or deleted for being negative; if a set is
   displayed, say how it was selected.
4. Anything paid for or incentivised is disclosed next to it.
5. Logos of other companies need their permission, not just a scrape from a
   press page.

---

## 4. Accessibility — the ADA demand-letter wave (5,000+ US businesses sued in
2025)

**The pattern.** US plaintiffs sue under Title III of the ADA (and state
equivalents) when a site cannot be used with a screen reader: unlabelled form
fields, images without alt text, contrast below 4.5:1, keyboard traps, modals
that swallow focus. Most suits are settled, and the cost is dominated by
remediation deadlines and monitoring, not the judgement.

**What this repo does.**
- An automated accessibility suite runs in CI:
  `apps/web/playwright-test/tests/accessibility.spec.ts`. It injects axe-core
  over the landing page, sign-in, shipment tracking, and every legal and
  marketing page, and **fails the build on any serious or critical finding**.
  The page list is in that file; a new public page belongs in it. The list must
  cover every entry in `INDEXABLE_ROUTES` (`src/config/seo.ts`) — a page a
  search engine may index is a page a plaintiff's scan can find. Ten marketing
  routes (pricing, calculator, both "alternative" pages, the six corridor
  pages) were indexed but never scanned until 2026-12-07, when they were added
  and passed clean.
- Practical rules in the codebase: one `<h1>` per page with ordered headings,
  labelled form controls, visible focus outlines, `prefers-reduced-motion`
  honoured (all animations), and 200%-zoom usability at the layout level.
- `src/app/accessibility/page.tsx` publishes the standard we aim at (WCAG 2.2
  AA), what is checked automatically, the known limitations (admin tooling,
  third-party embeds, and the fact that automated scans catch roughly a third
  of real barriers), and the feedback channel. It is linked from the landing
  footer and the marketing nav.
- `contact.shipin@gmail.com` is the reporting channel, with a five-business-day reply
  commitment stated on the page.

**Before you ship a new customer-facing surface.**
1. Add the route to `PUBLIC_PAGES` in the accessibility spec.
2. Use semantic landmarks (`<main>`, `<nav>`, `<header>`) and one `<h1>`.
3. Label every input; wire `aria-describedby` for help and error text.
4. Check contrast for new text/badge colours in both themes.
5. Never remove the focus outline; never trap focus in a modal.

**What this does not do.** An automated scan is not a conformance audit. It
catches maybe a third of barriers. If ShipIN grows into markets where ADA
litigation is common, the next step is a manual audit with a screen reader and,
once real money depends on it, a third-party one — that decision belongs to the
owner, not to this file.

---

## If you are reading this because something is on fire

- **A demand letter or complaint about accessibility** — fix the named page
  first (it is usually one form or one contrast token), then answer with the
  statement page and the CI evidence. Do not reply with a promise to
  "look into it" without a date.
- **A complaint about data reaching Google** — check the served HTML for
  `fonts.googleapis.com` / `fonts.gstatic.com`, and the CSP header for the same
  origins. Both should be absent; the test at
  `src/lib/securityHeaders.test.ts` says so.
- **A screenshot of something our site said that is not our policy** — find
  where it came from (there is no generated surface today, so this means static
  copy). Fix the copy, then record it in this file.
