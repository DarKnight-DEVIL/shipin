"use client";

/**
 * Slow-loading hint for route skeletons.
 *
 * The skeleton keeps the page from looking frozen; this adds an explanation
 * once the wait is long enough to feel wrong, without claiming progress the app
 * cannot measure. Place inside a `role="status"`/`aria-busy` skeleton.
 */

import { useEffect, useState } from "react";

export default function LoadingHint({
  label = "Still loading…",
  delayMs = 5000,
}: {
  label?: string;
  delayMs?: number;
}) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs]);

  if (!slow) return null;

  return (
    <p role="status" className="mt-6 text-sm text-gray-500 dark:text-gray-400">
      {label} If this takes much longer, check your connection — this page needs
      the network.
    </p>
  );
}
