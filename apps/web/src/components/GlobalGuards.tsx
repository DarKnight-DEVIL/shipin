"use client";

/**
 * Client-side global guards, lazy-loaded.
 *
 * SessionExpiryGuard and OfflineBanner are useful on every page but are pure
 * client behaviour: a static page such as /terms makes no API calls and never
 * sees either render. Importing them statically in the root layout pulled both
 * into the shared chunk every route ships, which the bundle budgets caught
 * (+7 KB on pages that never use them). Loading them here keeps the behaviour
 * identical while the code arrives only when the browser actually runs it.
 */

import dynamic from "next/dynamic";

const OfflineBanner = dynamic(
  () => import("@/components/ui/OfflineBanner"),
  { ssr: false }
);

const SessionExpiryGuard = dynamic(
  () => import("@/components/SessionExpiryGuard"),
  { ssr: false }
);

export default function GlobalGuards() {
  return (
    <>
      <OfflineBanner />
      <SessionExpiryGuard />
    </>
  );
}
