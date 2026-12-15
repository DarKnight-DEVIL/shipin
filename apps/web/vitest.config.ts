import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

// Payment and compliance floors, plus the globs they apply to. They live in
// their own module so `scripts/check-coverage-globs.mjs` can assert that every
// glob still resolves to a file: Vitest skips a glob-keyed threshold silently
// when nothing matches it.
import {
  COVERAGE_GLOB_THRESHOLDS,
  GLOBAL_COVERAGE_FLOORS,
  PACKAGES_GLOBAL_FLOORS,
} from "./coverage-thresholds.mjs";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // `server-only` throws when imported outside a React Server Component
      // bundle; tests exercise those modules directly, so stub it out.
      "server-only": path.resolve(__dirname, "./vitest.server-only-stub.ts"),
    },
    conditions: ["test"],
  },
  test: {
    globals: true,
    environment: "node",
    isolate: true,
    // A cold module import inside a beforeAll can exceed the 10 s default when
    // the full suite runs on a loaded machine (observed 2026-12-03: three
    // HookTimeoutError flakes in one run, all passing in isolation, and a
    // test:coverage run aborted before the floors could be evaluated). 20 s
    // covers the worst observed cold start without masking a genuinely hung
    // setup — a hook that needs more than that is a bug worth seeing.
    hookTimeout: 20_000,
    // Same load-flake class as the hook timeout above, and the same fix. The
    // default 5 s is enough for every test in isolation — the full suite is
    // ~40 s of wall clock across parallel workers, so a single test that
    // normally takes 200 ms can lose the CPU for seconds while a build, a
    // deploy or another workspace task is running on the same machine. That is
    // the shape of the one intermittent failure this repo has carried: a
    // dead-letters assertion that passes every time it is run alone and failed
    // twice inside a full run. Root cause is inferred from that signature, not
    // proven — if it ever fails again, read the reported message before
    // raising this further; a real assertion failure looks different.
    testTimeout: 20_000,
    setupFiles: ["./vitest.setup.ts"],
    // `scripts/**` carries the migration suite; without it the only test for
    // the quote-expiry backfill never ran.
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.{ts,tsx}"],
    // Defensive: running the suite while a build is in flight once made Vitest
    // collect 1724 files instead of 375 and report 1613 failures. That was
    // never reproduced against a settled tree (the build output holds no test
    // files now), so this is insurance rather than a diagnosed fix — the build
    // directories have no business being globbed in any state.
    exclude: [
      "**/node_modules/**",
      "**/.next/**",
      "**/.open-next/**",
      "**/dist/**",
    ],
    // ---------------------------------------------------------------------------
    // Coverage thresholds.
    // ---------------------------------------------------------------------------
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html", "lcov"],
      // Component `.ts` modules are hooks and pure helpers with real logic
      // (metric links, count-up animation, relative dates); they are measured
      // here. The `.tsx` presentational components stay out — they are covered
      // by the E2E pass and their behaviour only shows up in a browser.
      include: [
        "src/lib/**",
        "src/features/**/*.ts",
        "src/app/api/**/*.ts",
        "src/components/**/*.ts",
        // The one remaining workspace package (ui/shared/utils were removed in
        // the §2.6 orphan cleanup).
        "packages/config/src/**",
      ],
      exclude: [
        "src/app/api/**/route.test.ts", // test files are not production code
        "src/types/**",
        "src/styles/**",
        "src/components/ui/index.ts", // re-export barrel: no executable statements
        "src/components/settings/settingsStyles.ts", // static class names, no logic
        "src/lib/firebase.ts", // lazy singleton with App Check init & emulator connect — requires integration test (see TESTING.md), not unit-testable in isolation
        "src/lib/pdf/index.ts", // re-export barrel: no executable statements
        "src/features/**/types/README.md", // feature docs, not runtime code
        "**/README.md",
        "src/lib/paypal/__fixtures__/**", // fixtures: shared utilities, not production code
        "src/lib/*/__fixtures__/**", // general fixture exclusion pattern
      ],
      thresholds: {
        // Global floor — every module must be exercised. Shared with the
        // checker script so "the global minimum" has one definition.
        ...GLOBAL_COVERAGE_FLOORS,
        perFile: true,

        // ---- Payment-critical and DPDP/GDPR compliance subtrees ----
        // Each glob is checked on its own aggregate, so a strong sibling cannot
        // carry a weak subtree. Every glob must match a file, or its gate is
        // dead weight — `npm run check:coverage-globs` enforces that in CI.
        ...COVERAGE_GLOB_THRESHOLDS,

        // ---- Package-level coverage floors ----
        // Each glob is checked on its own aggregate, so a strong sibling cannot
        // carry a weak subtree. Every glob must match a file, or its gate is
        // dead weight — `npm run check:coverage-globs` enforces that in CI.
        ...PACKAGES_GLOBAL_FLOORS,
      },
    },
  },
});
