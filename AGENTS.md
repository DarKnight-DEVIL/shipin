# AGENTS.md

ShipIN is a production SaaS: international shopping and forwarding via a Next.js 16 web app, Firebase Auth/Firestore, PayPal, Cloudflare R2, Upstash Redis, hosted on Cloudflare Workers.

Before making changes, read:

- `CLAUDE.md` — engineering rules and repo-specific conventions.
- `docs/PLAYBOOK.md` — the 15-layer operating baseline and current gaps.
- `docs/COMPLIANCE-WEB.md` — the four web liabilities this product is exposed to (Google Fonts, automated answers, reviews/testimonials, accessibility) and the rules for touching those surfaces. Read it before adding a font, a third-party script, any customer-facing statement, social proof, or a new public page.
- `PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/OPERATIONS.md`, and `SECURITY_AUDIT.md` when the task touches product scope, architecture, data changes, or security.
- `docs/ENGINEERING-CHECKLIST.md` before claiming the stack does or does not handle something (TLS, rate limiting, soft deletes, i18n, ...). It says which items are covered, which are partial, and which cannot apply to this stack, with a file pointer behind every claim.

## Rules

- Plan before code. For non-trivial work, propose the approach, affected files, risks, and verification before editing.
- Keep diffs small and reviewable. One concern per commit; one feature per branch.
- Do not add dependencies without explicit approval.
- Server code is the source of truth. Validate inputs, enforce authorization, and scope data access in API routes, services, Firestore rules, or R2 access checks — never only in the UI.
- Every new API route needs: route classification, validation, authorization, error handling, tests, and docs when the contract changes.
- Every data-model change needs: migration or documented additive step, Firestore rules update where applicable, index/list-cap checks, and a regression test.
- Money changes are higher-risk. Preserve minor-unit invariants, transactional wallet behavior, idempotent payment paths, and money-glob checks.
- Do not edit a test merely to make it pass. If a test exposes a bug, fix the code and add a regression test.
- Show skipped, stubbed, mocked, or hard-coded behavior explicitly.
- Record durable decisions in the relevant doc under `docs/` or in `CLAUDE.md`.

## Verification

Before declaring a task complete:

### Local (before push)
1. Run `npm run typecheck`.
2. Run `npm run lint`.
3. Run `npm test`, or the targeted test file first when the change is local.

### CI (on push/PR) — GitHub Actions handles automatically
4. `npm run build` (production build + bundle budgets + static CSP + env inlining)
5. `npm run test:coverage` (with coverage gates: `check:coverage-globs`, `check:compliance-tests`, `check:money-globs`, `test:contract`)
6. Run the matching `check:*` scripts (`check:workflows`, `check:firestore-indexes`, `check:firestore-list-caps`, `check:orphan-modules`, `check:user-profile-reads`, `check:env-inlining`, `check:authorized-domains`, `check:static-csp`, `check:bundle-budget`)
7. Secret scan (TruffleHog), E2E smoke tests

Then list files changed, commands run, assumptions made, and anything that still needs owner confirmation.
