import type { NextConfig } from "next";
import { readFileSync } from "node:fs";
import path from "node:path";
import withBundleAnalyzer from "@next/bundle-analyzer";
import { withSentryConfig } from "@sentry/nextjs/config";

import { STANDALONE_OUTPUT_EXCLUDES } from "./standalone-output-excludes.mjs";

const ANALYZE = process.env.ANALYZE === "true";

// Firebase's auth helper (the /__/auth handler and iframe that complete
// popup and redirect sign-ins) lives on <project>.firebaseapp.com. Hosted
// anywhere else — Vercel included — the browser partitions that third-party
// storage, the helper's result never reaches the page, and sign-in returns
// to the app silently signed out (getRedirectResult resolves null). Proxying
// /__/auth through this app makes the helper same-origin, which is Firebase's
// documented fix for apps not served by Firebase Hosting:
// https://firebase.google.com/docs/auth/web/redirect-best-practices (Option 3).
const FIREBASE_PROJECT =
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || null;

/**
 * The project declared in `.firebaserc` — the same default `firebase deploy`
 * and the emulator scripts use. Consulted only for a production build outside
 * Vercel: a check build (turbo task in a sandbox) carries no deployment
 * environment, while a Vercel deployment must supply its own. `next build` runs
 * with cwd = apps/web, so the repo root is two levels up.
 */
function repoFirebaseProject(): string | null {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(path.resolve(process.cwd(), "../../.firebaserc"), "utf8")
    );
    const fallback = (parsed as { projects?: Record<string, unknown> } | null)
      ?.projects?.default;

    return typeof fallback === "string" && fallback.trim()
      ? fallback.trim()
      : null;
  } catch {
    return null;
  }
}

// A production build without any project id would silently proxy the auth
// helper to a hardcoded project — sign-in would fail, or complete against the
// wrong project, with nothing visibly wrong until a customer tried it. A Vercel
// deployment missing the variable is a configuration error and must fail here;
// only an env-less check build may fall back to the repo's declared project.
const REPO_FIREBASE_PROJECT =
  process.env.NODE_ENV === "production" &&
  !FIREBASE_PROJECT &&
  !process.env.VERCEL
    ? repoFirebaseProject()
    : null;

if (
  process.env.NODE_ENV === "production" &&
  !FIREBASE_PROJECT &&
  !REPO_FIREBASE_PROJECT
) {
  throw new Error(
    "NEXT_PUBLIC_FIREBASE_PROJECT_ID is required for a production build: the /__/auth rewrite targets <project>.firebaseapp.com."
  );
}

if (REPO_FIREBASE_PROJECT) {
  console.warn(
    "[next.config] NEXT_PUBLIC_FIREBASE_PROJECT_ID is not set; using the .firebaserc default for the /__/auth rewrite. Set the variable in real deployment environments so the client config is populated too."
  );
}

// Development fallback: `next dev` without .env.local still boots, and the auth
// helper points at this repository's own project.
const FIREBASE_AUTH_HELPER_ORIGIN = `https://${
  FIREBASE_PROJECT ?? REPO_FIREBASE_PROJECT ?? "shipin-9576a"
}.firebaseapp.com`;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Inline the source-map flag at build so /api/health can report it without
  // the build token ever reaching the Worker. `NEXT_PUBLIC_*` is replaced by
  // Next at build time; the server and client bundles both see the value.
  env: {
    NEXT_PUBLIC_SENTRY_SOURCE_MAPS_ENABLED:
      process.env.SENTRY_AUTH_TOKEN?.trim() ? "1" : "",
  },
  // Vercel builds Next.js itself and runs one function per route, so it must
  // not get standalone output. Standalone is for the targets that run a single
  // traced Node server — the Docker image and `npm start` — and emitting it for
  // Vercel too made the deployment one generic `index` function executing the
  // traced tree, which crashed on a runtime `require()` of jose's ESM entry
  // (jwks-rsa, pulled in by firebase-admin). Vercel sets VERCEL=1 in its build
  // environment; see scripts/prepare-standalone.mjs, which skips itself there.
  output: process.env.VERCEL ? undefined : "standalone",
  // The tracer follows filesystem reads in server code, so local run artefacts
  // end up in the standalone tree (coverage/ alone is 13 MB) and from there in
  // anything built out of it. Keys are route globs and '*' matches every route.
  // The separate `instrumentation` trace — the one that walks src/app/api — is
  // not part of that per-route pass, so scripts/prepare-standalone.mjs prunes
  // the same STANDALONE_ARTEFACTS list from the tree it serves.
  outputFileTracingExcludes: {
    "*": [...STANDALONE_OUTPUT_EXCLUDES],
  },
  productionBrowserSourceMaps: Boolean(process.env.SENTRY_AUTH_TOKEN?.trim()),
  poweredByHeader: false,
  // Workspace packages ship TypeScript sources rather than a build output, so
  // Next has to compile them as part of the app graph.
  // firebase-admin/jose/jwks-rsa are NOT transpiled — they are server-only.
  // Each file that imports them must have `import 'server-only'` at the top.
  transpilePackages: ["@shipin/config"],
  images: {
    // Cloudflare Workers has no `sharp`, and no `IMAGES` binding is configured,
    // so `/_next/image` is a passthrough there: it adds a request and returns
    // the original bytes. Declaring the images unoptimized makes that explicit
    // and drops the extra hop. The only remote images are avatars from
    // lh3.googleusercontent.com and R2 photos whose presigned URLs the optimizer
    // could never cache anyway (the R2 call sites already set `unoptimized`).
    //
    // Decision (before the DNS move, 2026-12-11): keep it free. Revisit with a
    // Cloudflare Images loader once a custom domain gives us a zone to measure
    // transforms on - `docs/CLOUDFLARE-MIGRATION.md` records the options.
    unoptimized: true,
    // AVIF first, WebP next: both are far smaller than the source JPEG/PNG for
    // the same visual quality, which is an LCP win on the photo-heavy request
    // pages. Next falls back to the original format for unsupported browsers.
    formats: ["image/avif", "image/webp"],
    // Firebase Auth fills `photoURL` with the Google account picture, which is
    // served from lh3. Without this entry next/image refuses the src at render
    // time ("hostname is not configured") and every admin customer avatar is a
    // broken image. The R2 photos are deliberately NOT listed: they are
    // presigned, per-request URLs on <account>.r2.cloudflarestorage.com, so they
    // cannot be cached by the optimizer at all (see the `unoptimized` props at
    // the R2 call sites).
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
        pathname: "/**",
      },
    ],
  },
  experimental: {
    // Tree-shake barrel imports from these packages instead of bundling
    // their whole entry graph into every page that touches them. `date-fns`
    // was listed here while nothing imported it; it is gone from the
    // dependency list too, so it cannot creep back in as a bundle cost.
    optimizePackageImports: ["lucide-react", "recharts", "framer-motion"],
  },
  async rewrites() {
    // Transparent proxy (a 302 would defeat the purpose): the browser sees
    // the auth helper on this origin, so its storage is not partitioned.
    // Pair this with the same-origin authDomain in src/lib/firebase.ts.
    return [
      {
        source: "/__/auth/:path*",
        destination: `${FIREBASE_AUTH_HELPER_ORIGIN}/__/auth/:path*`,
      },
      // The SDK also fetches its Firebase Hosting config file from the auth
      // domain; on this origin it would 404 on every load (harmless but
      // noisy), so serve the real one through the same proxy.
      {
        source: "/__/firebase/:path*",
        destination: `${FIREBASE_AUTH_HELPER_ORIGIN}/__/firebase/:path*`,
      },
    ];
  },
  async headers() {
    // Production only. Next warns that a custom /_next/static Cache-Control can
    // break its development behavior — Fast Refresh re-fetches chunks and a
    // year-long `immutable` makes the browser refuse — and the pin exists for
    // the deployed build, where every filename is content-hashed anyway.
    if (process.env.NODE_ENV !== "production") return [];

    return [
      {
        // Build output under /_next/static carries a content hash in every
        // filename, so a year of immutable caching cannot serve a stale chunk:
        // a new build produces new names. Setting it here makes that decision
        // explicit and testable instead of inheriting whatever the host or the
        // framework default happens to be that week.
        source: "/_next/static/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
};

// withSentryConfig is what loads the convention files sentry.client.config.ts
// and sentry.edge.config.ts into their bundles - without it those inits never
// run and the client/edge integration is dead code. The server config is
// imported explicitly by instrumentation.register instead, per the v8+ setup.
// Source-map upload is skipped automatically when SENTRY_AUTH_TOKEN is absent;
// disabling it explicitly keeps the no-token build log honest.
export default withBundleAnalyzer({ enabled: ANALYZE })(
  withSentryConfig(nextConfig, {
    silent: true,
    // `sourcemaps.upload` rather than the older `sourcemaps.disable`: the SDK
    // deprecated the negative form in 11.24 (it warns at build time and is
    // removed in v12). The meaning is inverted, not changed — upload when a
    // token is present, skip when it is not, which is what the deploy's
    // sourceMapsEnabled health gate asserts.
    sourcemaps: { upload: Boolean(process.env.SENTRY_AUTH_TOKEN?.trim()) },
    // Documented as tree-shaking replay recorder modules, but the flag is
    // implemented in the webpack path only - under Turbopack (Next 16's
    // default) it measurably changes nothing (334 KB with or without). Kept
    // so a future webpack build, or a Turbopack implementation, gets it for
    // free.
    bundleSizeOptimizations: {
      excludeReplayIframe: true,
      excludeReplayShadowDom: true,
    },
  })
);
