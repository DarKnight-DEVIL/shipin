# ShipIN — Contribution Guide

## Getting Started

### Git hooks (one-time per clone)

```bash
git config core.hooksPath .githooks
```

The pre-commit hook (`.githooks/pre-commit`, dependency-free) then checks
every staged file before a commit is created:

1. **Secret tripwire** — blocks a private-key block, or a literal assignment
   to a known secret variable (`PAYPAL_APP_SECRET`, `R2_SECRET_ACCESS_KEY`,
   `CRON_SECRET`, …). The full scan stays in CI (TruffleHog); this catches
   the obvious paste locally.
2. **Prettier** — checks *new* formatting drift only: a staged
   `ts/tsx/js/mjs/json/css/md` file must be formatted if it is new, or if it
   was already formatted at HEAD. A file that was unformatted at HEAD is
   skipped and counted, so a file's existing formatting debt does not block
   every edit to it; format such a file when you next edit it. About a quarter
   of `apps/web/src` is in that state today. Line endings are ignored (the tree
   mixes LF and CRLF and `endOfLine: "auto"` accepts either).
3. **ESLint** — on staged source files under `apps/web`.

Bypass with `git commit --no-verify`. CI then runs the secret scan, lint,
typecheck, tests and the production build — but **not** Prettier, so
formatting is only gated by this hook.

### Prerequisites
- Node.js >= 22.12 (engines field); `.nvmrc` set to 24
- npm >= 10

### Local Setup

```bash
# Clone and install
git clone <repo-url>
cd shipin
npm install

# Copy environment template and fill in secrets
cp apps/web/.env.example apps/web/.env.local

# Start dev server
npm run dev
```

Visit `http://localhost:3000` to see the app.

### Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Start development server |
| `npm run build` | Production build |
| `npm start` | Serve the production build (standalone server) |
| `npm run lint` | ESLint checks |
| `npm test` | Run Vitest unit tests |
| `npm run test:watch` | Watch mode for tests |
| `npm run test:coverage` | Tests with coverage report |
| `npm run emulators` | Emulators + Emulator UI (`localhost:4000`) + dev server |
| `npm run analyze` | Build with bundle size analysis |
| `npx playwright test` | Run Playwright E2E smoke tests |
| `npx playwright test --ui` | Interactive E2E test runner |

## Testing

All new code must include tests. Unit tests live next to the modules they cover (`*.test.ts`).

```bash
# Run all tests
npm test

# Run a single test file
npm test -- src/lib/validation.test.ts

# With coverage thresholds
npm run test:coverage
```

### E2E Tests

Playwright tests require a running dev server (started automatically by the config):

```bash
npx playwright test
npx playwright test --headed   # Visible browser for debugging
npx playwright test --ui       # Interactive UI mode
```

### Accessibility Tests

The project uses `eslint-plugin-jsx-a11y` for compile-time ARIA/semantic HTML checks. Running `npm run lint` will surface accessibility issues. For runtime axe-core scans, see the `axe-core` setup in test fixtures.

## Code Standards

- **TypeScript strict mode** is enforced — no `any` without justification
- All API routes must validate input via Zod schemas in `src/lib/validation.ts`
- All API routes must use `withErrorHandler` from `@/utils/errors`
- Auth check guards are in `src/lib/auth.ts` — use them, don't write your own
- Component names: PascalCase; Feature folders follow `src/features/<name>/` pattern

## Pull Requests

1. Create a feature branch from `main`
2. Make sure `npm test` passes before submitting
3. Update `CHANGELOG.md` under `## Unreleased` with a summary of changes
4. PR title should follow [Conventional Commits](https://www.conventionalcommits.org/):
   - `fix:` bug fixes
   - `feat:` new features
   - `chore:` maintenance tasks
   - `security:` security improvements
   - `docs:` documentation only

## Security Reminders

- Never commit secrets or credentials — verify `.env*` is in `.gitignore`
- New API endpoints must have auth guards unless explicitly public (document why)
- New third-party dependencies should be reviewed for license and vulnerability status
