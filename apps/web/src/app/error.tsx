"use client";

import Link from "next/link";
import { useEffect } from "react";
import { AlertTriangle, Home, LifeBuoy, RotateCcw } from "lucide-react";

/**
 * Root error boundary: the last resort for a route that threw outside the
 * platform and admin boundaries. It keeps the page's own explanation, a retry,
 * two ways forward and a reference support can trace.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // The digest is the only handle on the server-side stack; log it, not the
    // message, which can contain customer data from a failed render.
    console.error("[route] Page error:", {
      name: error.name,
      digest: error.digest,
    });
  }, [error]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-white px-6 py-16 text-slate-900 dark:bg-gray-950 dark:text-white">
      <div
        role="alert"
        className="w-full max-w-lg rounded-2xl border border-orange-500/40 bg-orange-500/5 p-8"
      >
        <div className="flex items-center gap-3">
          <AlertTriangle size={26} className="text-orange-400" />
          <h1 className="text-xl font-semibold">
            This page could not be loaded
          </h1>
        </div>

        <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">
          Something failed before the page could finish rendering. Your account,
          orders and saved work are unaffected. Try again first; if it keeps
          happening, support can trace it from the reference below.
        </p>

        {error.digest ? (
          <p className="mt-3 font-mono text-xs text-slate-500">
            Reference: {error.digest}
          </p>
        ) : null}

        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-orange-600"
          >
            <RotateCcw size={16} /> Try again
          </button>
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Home size={16} /> Back to home
          </Link>
          <Link
            href="/support"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <LifeBuoy size={16} /> Contact support
          </Link>
        </div>
      </div>
    </main>
  );
}
