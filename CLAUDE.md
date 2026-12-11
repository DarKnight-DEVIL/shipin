# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Before non-trivial work, also read `AGENTS.md` and `docs/PLAYBOOK.md`. The playbook is the operating baseline for ShipIN; `docs/PLAYBOOK.md` tracks the current 15-layer status, required gates, and open gaps. Read `docs/COMPLIANCE-WEB.md` before adding a font or CDN script, an automated/generated answer surface, any review or testimonial, or a new public page: each maps to a ruling that has already cost someone money.

## Tech Stack

- **Framework**: Next.js 16.4.6 (App Router) with React 19.3.1
- **Runtime**: Node 24 (`.nvmrc`, CI `NODE_VERSION`); `engines` allows >=22.12 as the floor, and CI runs 24 only
- **Language**: TypeScript with strict mode
- **Styling**: Tailwind CSS v4
- **Database**: Firebase (Firestore for data, Auth for authentication, Storage for files)
- **Storage**: Cloudflare R2 (uploaded via AWS SDK)
- **Payments**: PayPal (client-side via PayPal SDK, backend verification)
- **Email**: Firebase Admin SDK (server-side) + Resend (for customer emails)
- **PDF Generation**: react-pdf/renderer and jspdf (client-side)
- **3D/Animations**: three.js (dashboard globe, dynamically imported), Framer Motion (page transitions), Motion
- **UI Components**: Lucide React (icons), Sonner (toasts), yet-another-react-lightbox (gallery)
- **Analytics**: none in-app (Vercel Analytics was removed with the host; Cloudflare Web Analytics is the option if page views are wanted)

## Development Commands

```bash
npm install              # Install dependencies
npm run dev              # Start local dev server (http://localhost:3000)
npm run build            # Build for production (also runs in CI on push)
npm run start            # Serve the production build (standalone server.js)
npm run lint             # Run ESLint (config in package.json)
npm test                 # Run tests locally (CI runs full coverage suite)
```

**Local verification (before push):** `npm run typecheck && npm run lint && npm test`
**CI handles on push:** build + bundle budgets + test:coverage (with all coverage gates) + check:* scripts + secret scan + E2E smoke

**Testing** (all commands from the repo root):

```bash
npm test                      # Vitest unit suite (from the repo root)
npm run typecheck             # tsc --noEmit
npm run test:coverage         # unit suite + the coverage floors
npm run test:rules            # Firestore rules against the emulator (needs a JDK)
npm run test:e2e:local        # production build + Firestore emulator + Playwright
npm run test:e2e:local -- --signed-in   # + Auth emulator, seeded admin
npm run check:workflows       # every .github/workflows file is UTF-8 YAML, and every
                              # local script it runs exists where the runner looks
npm run check:bundle-budget   # bundle size budgets
```

`test:e2e:local` needs a JDK on PATH (the emulators are Java). Unit tests live next to the modules they cover (`*.test.ts` / `*.test.tsx`); the emulator-level suites live in `playwright-test/` and `tests/rules/`. Add tests with the code they cover — a bug fix without a regression test is not finished.

## gstack Skills

For web browsing and automation, use the `/browse` skill from gstack instead of `mcp__claude-in-chrome__*` tools. The gstack skill suite provides specialized agents for various tasks:

### Available gstack Skills:
- `/office-hours` - YC Office Hours — two modes
- `/plan-ceo-review` - CEO/founder-mode plan review
- `/plan-eng-review` - Eng manager-mode plan review
- `/plan-design-review` - Designer's eye plan review — interactive, like CEO and Eng review
- `/plan-devex-review` - Interactive developer experience plan review
- `/design-consultation` - Design consultation: understands your product, researches the landscape, proposes a complete design system
- `/design-shotgun` - Design shotgun: generate multiple AI design variants, open a comparison board, collect structured feedback, and iterate
- `/design-html` - Design finalization: generates production-quality Pretext-native HTML/CSS
- `/design-review` - Designer's eye QA: finds visual inconsistency, spacing issues, hierarchy problems, AI slop patterns, and slow interactions — then fixes them
- `/review` - Pre-landing PR review
- `/deslop-shared-libs` - Find worthwhile shared-code extractions in recent work
- `/test-audit` - Find low-value or duplicate tests and the test-only code they keep alive
- `/ship` - Ship workflow: detect + merge base branch, run tests, review diff, bump VERSION, update CHANGELOG, commit, push, create PR
- `/eval-plan` - Preregister a paid eval, dry-run it at zero cost, then run a three-item priced pilot whose spend table gates approval
- `/land-and-deploy` - Land and deploy workflow
- `/canary` - Post-deploy canary monitoring
- `/benchmark` - Web performance regression detection
- `/browse` - Drive a real browser through Aside: open a page, read it, click through a flow, take screenshots, check console errors
- `/connect-chrome` - Launch GStack Browser — AI-controlled Chromium with the sidebar extension baked in
- `/qa` - Fix browser/API/CLI/job/worker/webhook bugs
- `/qa-only` - Report browser/API/CLI/job/worker/webhook bugs
- `/scrape` - Pull data from a web page through the Aside browser — your real, already signed-in sessions
- `/setup-browser-cookies` - Import cookies from your real Chromium browser into the headless browse session
- `/setup-deploy` - Configure deployment settings for /land-and-deploy
- `/setup-gbrain` - Set up gbrain for this coding agent: install the CLI, initialize a local PGLite or Supabase brain, register MCP, capture per-remote trust policy
- `/retro` - Weekly engineering retrospective
- `/investigate` - Systematic debugging with root cause investigation
- `/document-release` - Release documentation audit
- `/document-generate` - Generate missing documentation from scratch for a feature, module, or entire project
- `/codex` - OpenAI Codex CLI wrapper — three modes
- `/cso` - Security audit: supported static findings; qualified profiles add reproduction and repair candidates
- `/autoplan` - Auto-review pipeline — reads the full CEO, design, eng, and DX review skills from disk and runs them sequentially with auto-decisions using 6 decision principles
- `/plan-devex-review` - Live developer experience audit
- `/careful` - Safety guardrails for destructive commands
- `/freeze` - Restrict file edits to a specific directory for the session
- `/guard` - Full safety mode: destructive command warnings + directory-scoped edits
- `/unfreeze` - Clear the freeze boundary set by /freeze, allowing edits to all directories again
- `/gstack-upgrade` - Upgrade gstack to the latest version
- `/learn` - Manage project learnings

## Directory Structure

```
src/
├── app/
│   ├── api/                          # Server-side API routes
│   │   ├── admin/                    # Admin-only endpoints
│   │   ├── paypal/                   # PayPal integration
│   │   ├── r2/                       # R2 file uploads
│   │   ├── requests/[id]/            # Request-specific operations
│   │   └── send-*.ts                 # Email sending endpoints
│   ├── admin/                        # Admin dashboard (protected by AdminGuard)
│   │   ├── AdminGuard.tsx            # HOC protecting admin routes (auth + role check)
│   │   ├── layout.tsx                # Admin sidebar navigation
│   │   ├── dashboard/                # Admin dashboard pages
│   │   ├── requests/                 # Request management
│   │   ├── purchasing/               # Purchasing workflow
│   │   └── warehouse/                # Warehouse operations
│   ├── (platform)/                   # Public layout wrapper
│   ├── login/                        # Authentication pages
│   ├── track/                        # Tracking page
│   ├── layout.tsx                    # Root layout (PayPalProvider, ThemeProvider, Toaster)
│   └── page.tsx                      # Landing page
├── components/
│   ├── admin/                        # Admin-specific components
│   ├── checkout/                     # Checkout flow components
│   ├── landing/                      # Landing page sections
│   ├── payment/                      # Payment components
│   ├── request/                      # Request management UI
│   ├── support/                      # Support system
│   └── ui/                           # General UI components
├── lib/
│   ├── pdf/                          # PDF generation utilities
│   └── *.ts                          # Shared utilities (firebase, firestore, email, etc.)
└── types/                            # TypeScript type definitions
```

## Key Architectural Patterns

### Firebase Integration
- **Client-side**: Uses Firebase Web SDK (from `@/lib/firebase`)
- **Server-side**: Uses Firebase Admin SDK (from `@/lib/firebaseAdmin`)
- **Authentication**: Guard logic lives in `AdminGuard.tsx` and purposeful auth providers
- **User Profiles**: Stored in `users` collection; role field determines access
- **Query Strategy**: Firestore queries must execute client-side (use `useEffect`), move `getDocs` to component level, not at top-level query

### Route Protection
- **Admin Guard Pattern**: `src/app/admin/AdminGuard.tsx` ensures users have Firebase Auth AND role="admin"
- **Layout HOC Pattern**: `(platform)/layout.tsx`, `AdminGuard`, `PayPalProvider`, `ThemeProvider` wrap children components

### API Route Structure
- All API routes use standard Next.js App Router pattern: `GET | POST | PATCH` methods exporting route handlers
- Data fetching in API routes should use Firebase Admin SDK (no auth check needed on server)
- Request validation/checks happen at API level, not component level where possible

### PayPal Integration
- Client SDK wrapped in `PayPalProvider` component
- Payment flow: Create order → Capture/verify → Update request → Send confirmation email
- Order capture verified in `src/app/api/paypal/capture-order/route.ts`

### Data Flow
1. **Requests**: Native Firestore documents in `requests` collection
2. **Status Tracking**: `statusHistory` timestamps on Request type
3. **Email**: Triggered via `/api/send-email` and feature notification services
4. **PDF Documents**: Generated via `react-pdf/renderer` (client) or `firebase-admin` (server)

### API Auth Classification (required for every route)

- `src/config/routeAuth.ts` holds the path table (`public` / `customer` / `admin`). The proxy only checks that a Bearer token is present for customer/admin routes; each handler does the real verification.
- `src/config/routeClassification.ts` throws for anything unclassified. The route list is `src/config/apiRoutes.generated.ts`, produced by `npm run gen:api-routes` — the walk lives in `scripts/lib/api-routes.mjs` so the server bundle never touches `node:fs`. `src/instrumentation.ts` calls it at boot (exit 1 on failure), and the tests re-walk the tree and fail when the manifest is stale. Adding a route without a classification fails the build, not just a request.
- Anonymous endpoints must be listed explicitly: `/api/auth/login-intent`, `/api/auth/password-leak-check`, `/api/csp-report` are `public` even though their prefixes are not.

### Startup Checks (`src/instrumentation.ts`)

`register()` runs before the server accepts traffic:

1. `validateProductionRequiredEnv()` — exits 1 when the rate-limit store (or `PAYPAL_WEBHOOK_ID`) is missing in production. `RATE_LIMIT_STORE_OPTIONAL=1` is the single documented opt-out, used only by `scripts/e2e-local.mjs` and the `e2e` CI job.
2. Route classification (above).
3. Boot-time App Check client initialisation (with a per-request fallback).
4. Warning-only reporters: missing rate-limit store, App Check enforced without a site key, India Post credentials missing in production. These show up as `degraded` on `/api/health` instead of crashing.

The deployment ships no error-reporting SDK. Uncaught route errors are logged by Next; an App Check rejection spike is the one condition that pages a human, via the Discord webhook in `src/lib/appCheckMetrics.ts`.

### Money Paths

- Customers cannot top up their own wallet: `/api/paypal/create-wallet-topup` and `capture-wallet-topup` were removed, and `/wallet` is a statement rather than a checkout. Credit is issued by an admin (`/api/admin/wallet/credit`, capped by `WALLET_CREDIT_MAX`). Orders created before that still hold `capturePending: true` until `sweepPendingTopups` settles or abandons them, so the sweep and its flag write stay: it is the only trace of a charge whose credit failed.
- Erasure (`/api/user/erase`) anonymises `requests` and the profile, deletes the Auth user last, and keeps its own rights-request document as the audit trail.
- R2 inspection photos are authorised through `src/lib/r2Access.ts` (request owner or admin). Keys are `inspection/<requestId>/<uuid>.<ext>`; those `<Image>` call sites are `unoptimized` because presigned URLs are short-lived by design. The lifetime is per purpose in `src/lib/r2UrlPolicy.ts` — inspection 60 minutes, shipping label 15 — tunable with `R2_INSPECTION_URL_TTL_SECONDS` / `R2_LABEL_URL_TTL_SECONDS`, with the purpose derived from the key prefix rather than chosen by the caller.

### Path Aliases
- `@/*` → `./src/*` (configured in tsconfig.json)

## Environment Variables

Critical env vars required:
- `NEXT_PUBLIC_PAYPAL_CLIENT_ID` (client-side PayPal)
- `PAYPAL_CLIENT_ID` (server-side PayPal)
- `PAYPAL_SECRET` (server-side PayPal)
- Firebase config in `@/lib/firebase.ts` (development only, not committed)
- Firebase Admin config in `@/lib/firebaseAdmin.ts` (production only, not committed)
- `RESEND_API_KEY` (for customer emails)
- R2/CLOUDFLARE_ACCOUNT_ID and R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY (for uploads)

## Important Configuration

### next.config.ts
- React Strict Mode **enabled** by default in Next.js 16 (see `next.config.ts`)
- `output: 'standalone'`, except on Vercel: `output` is `undefined` when `VERCEL=1`, so
  Vercel's own builder emits one function per route instead of running the traced tree as
  a single `index` function. `scripts/prepare-standalone.mjs` skips itself there.
  `npm run build` runs `scripts/prepare-standalone.mjs` after
  `next build`, so the traced `.next/standalone/apps/web/` tree already carries `public/`
  and `.next/static/` and boots when `server.js` is started directly. `npm start` runs the
  same idempotent script again through `prestart`.
  That script also prunes what the tracer copies and must not ship — coverage, Playwright
  artefacts and the real `.env*` credentials (`STANDALONE_ARTEFACTS` / `STANDALONE_ENV_FILES`
  in `apps/web/standalone-output-excludes.mjs`, which `outputFileTracingExcludes` also asks
  the tracer to skip); `npm start` reads the env files with `--env-file-if-exists` instead.

### Tailwind CSS v4 (no `tailwind.config.ts`)

There is no JS/TS Tailwind config. Tailwind v4 is configured in CSS, with the
PostCSS plugin wired up in `apps/web/postcss.config.mjs` (`@tailwindcss/postcss`).

- `apps/web/src/app/globals.css` is the config: `@import "tailwindcss"`,
  `@custom-variant dark (&:where(.dark, .dark *))` for the `.dark` class next-themes
  sets, and `@theme inline { … }` mapping tokens (`--color-background`,
  `--font-sans`, …) onto the `--background` / `--font-geist-sans` variables defined
  in the same file.
- Adding a design token means editing `globals.css`, not a config object.
- There is no `@source` for workspace packages: `packages/config` is the only
  remaining workspace (ui/shared/utils were removed in the §2.6 orphan
  cleanup) and it ships no UI classes.

## Code Organization Principles

- **Extract shared DOM**: Share actual DOM across views (panel composition in `/admin/request/panels/`)
- **Standard naming**: Components named `PascalCase`, files mixed but follow patterns
- **Admin Pages**: Heavily refactored with tabbed/split-panes for specialized workflows
- **Dashboard**: Component-based stats with recharts visualization

### DO
- Add missing env var where clear
- Follow HOC pattern for route protection (AdminGuard)
- Use Firebase Admin SDK in API routes
- Leverage existing utility functions in `src/lib/*`
- Use centralized types in `src/types/*`

### DON'T
- Duplicate layout HOCs (use AdminGuard pattern)
- Apply the "skip features, options" philosophy to admin functionality—admin workflows are specific and purposeful
- Commit Firebase or PayPal secrets to repo

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
