# Performance checklist → this site

A 15-item speed checklist, mostly written for WordPress. Each line says what the
equivalent is here, whether it is done, and the number behind it where one
exists. Measured on 2026-11-28 against a local production build; the deployed
numbers come from the twice-weekly Lighthouse run.

| # | Checklist item | Here | State |
|---|---|---|---|
| 1 | Convert images to WebP | Every app image is SVG or WebP (`earth-texture.webp`, `clouds-texture.webp`). The only PNGs left are `og-image.png` (social card — PNG/JPEG is the safe format for scrapers) and favicons, which must be PNG/ICO | ✅ |
| 2 | Resize to display size | All five `<Image>` call sites declare `width`/`height` matching the rendered box (`400×225`, `80×80`, `44×44`, `400×176`); Next resizes per device. R2 inspection photos are `unoptimized` on purpose — they are short-lived presigned URLs | ✅ |
| 3 | Lazy-load below the fold | `next/image` is lazy by default and nothing sets `priority` — there is no above-the-fold `<img>`; the hero is the dynamically imported globe | ✅ |
| 4 | Fewer families and weights | Two families, both variable (so every weight from one file), `subsets: ["latin"]` only: `Geist` + `Geist_Mono` in `layout.tsx` | ✅ |
| 5 | Minify CSS and JS | Production build minifies both: 5.1 KB of CSS for the landing page, all JS chunks minified | ✅ |
| 6 | Defer non-critical JS, inline critical CSS | Heavy components are `next/dynamic` with `ssr: false`: the globe, the lightbox, and the whole PayPal checkout. Critical CSS ships in the document | ✅ |
| 7 | Delay third-party scripts | The PayPal SDK is the only third-party runtime, and it is triple-scoped: `PayPalScriptProvider` sits inside `PayPalCheckout`, which is `dynamic()` inside the two cards that offer payment. The landing page never loads it. There is no third-party analytics script | ✅ |
| 8 | Delete unused plugins | No plugin system. Unused modules are caught by `check:orphan-modules` (310 modules, all imported) | ✅ |
| 9 | Skip heavy page builders | Hand-written React; no builder | ✅ |
| 10 | CDN | Cloudflare edge | ✅ |
| 11 | Turn on caching | Pages: `s-maxage=31536000` on prerendered documents. Assets: `public, max-age=31536000, immutable` on every `/_next/static/*`. Personalised responses: `no-store` | ✅ |
| 12 | Managed cloud host | Cloudflare Workers | ✅ |
| 13 | DB cleanup and indexes | Composite indexes declared and CI-enforced (`check:firestore-indexes`); every list read bounded (33 declarations); retention purge and TTL crons delete what should not accumulate. No post revisions or comments exist to clean | ✅ |
| 14 | Page weight under 1–1.5 MB | **861 KiB** on the deployed site (Lighthouse, after the App Check change below); 1,099 KB measured locally by fetching every referenced asset | ✅ (56% of the ceiling) |
| 15 | Check speed twice a week | `perf-budget.yml` runs Lighthouse twice weekly against the deployed site (`.lighthouserc.json` holds the thresholds) | ✅ |

## Deployed result (Lighthouse, 2 runs each)

| | Before | After |
|---|---|---|
| Performance | 68 / 95 | **96 / 99** |
| Best practices | 74 | **100** |
| Accessibility / SEO | 100 / 100 | 100 / 100 |
| Largest contentful paint | 1.0 s | **0.7–0.8 s** |
| Total blocking time | 140–630 ms | **60–140 ms** |
| Cumulative layout shift | 0 | 0 |
| Page weight | 1,284–1,318 KiB | **861 KiB** |
| reCAPTCHA requests | 360 KiB, 48% unused | **0** |

The change: App Check used to start inside `ensureFirebaseApp()`, which the root
layout's auth handler calls on every page. That pulled reCAPTCHA Enterprise onto
the marketing pages, where nothing talks to the API. App Check now starts on the
first thing that needs an attestation - an API token request or the Firestore
client. The remaining best-practices gap is `valid-source-maps`, left open on
purpose: there is no error-reporting service to upload maps to privately, and
serving them publicly publishes the source.

## The measured landing page

Fetched over the wire (brotli), summing every asset the document references:

| Asset | Size |
|---|---|
| 15 JS chunks (framework + landing + globe) | ~1,078 KB |
| CSS | 5 KB |
| HTML | ~16 KB |
| **Total** | **1,099 KB** |

The heaviest single chunk is 234 KB (framework + the landing bundle). Everything
is served with `max-age=31536000, immutable`, so a returning visitor downloads
none of it again.

## What is deliberately not chased

- **Splitting the vendor chunks further.** Next already splits per route; the
  remaining weight is React and the landing page's own components. Shaving it
  would mean rewriting the hero, which is the product.
- **The globe's three.js chunk.** It is the hero's centrepiece and is already
  lazily loaded with a placeholder (`globe-panel__loading`) so the box is not
  blank while it arrives.
- **`priority` hints.** There is no above-the-fold raster image to prioritise.

## How to re-measure

```bash
npm run build && npm start            # terminal 1
# terminal 2: fetch the page and sum every asset it references
gh workflow run perf-budget.yml       # or wait for Monday/Thursday 06:20 UTC
```

The workflow needs `PRODUCTION_URL`; without it the job fails rather than
reporting a green run that measured nothing.
