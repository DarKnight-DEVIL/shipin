"use client";

/**
 * Global session-expiry guard.
 *
 * Mounted once in the root layout. When `apiClient` reports that a 401 survived
 * its token-refresh retry, this captures the page's typed fields, explains what
 * happened, and offers a sign-in link that returns to the same page. On the next
 * render of that page — after signing in — the captured fields are filled back
 * in. Passwords are never captured, and the snapshot is tab-scoped.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import {
  restoreTypedWork,
  sessionPageKey,
  snapshotTypedWork,
} from "@/lib/formDrafts";
import { SESSION_EXPIRED_EVENT } from "@/lib/sessionExpiry";

type Expiry = {
  next: string;
  saved: number;
};

export default function SessionExpiryGuard() {
  const [expiry, setExpiry] = useState<Expiry | null>(null);

  useEffect(() => {
    const onExpired = () => {
      const next = sessionPageKey();
      setExpiry({ next, saved: snapshotTypedWork(next) });
    };

    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  // After a reload or a return from sign-in, restore into a form that has
  // mounted. A form can also appear later (the address form lives in a closed
  // modal), so if nothing was filled the snapshot is kept and the DOM is
  // watched until a form takes it.
  useEffect(() => {
    let cancelled = false;
    let observer: MutationObserver | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;

    const attempt = () => {
      if (cancelled) return;

      const restored = restoreTypedWork();
      if (restored === 0) return;

      toast.success(
        `Restored ${restored} field${restored === 1 ? "" : "s"} you had typed.`
      );
      observer?.disconnect();
      observer = undefined;
    };

    const initial = setTimeout(() => {
      attempt();
      if (cancelled || typeof MutationObserver === "undefined") return;

      observer = new MutationObserver(() => {
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(attempt, 250);
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }, 800);

    return () => {
      cancelled = true;
      clearTimeout(initial);
      if (debounce) clearTimeout(debounce);
      observer?.disconnect();
    };
  }, []);

  if (!expiry) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-expired-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-white">
        <div className="flex items-center gap-3">
          <ShieldAlert size={22} className="text-amber-500" />
          <h2 id="session-expired-title" className="text-lg font-semibold">
            Your session expired
          </h2>
        </div>

        <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">
          The server stopped accepting your sign-in, so loading and saving
          stopped working.{" "}
          {expiry.saved > 0
            ? `We kept the ${expiry.saved} field${
                expiry.saved === 1 ? "" : "s"
              } you had typed on this page.`
            : "Nothing you had typed here was lost."}
        </p>

        <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">
          Sign in again to continue — you will come back to this page, with your
          entries filled in.
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Link
            href={`/login?next=${encodeURIComponent(expiry.next)}`}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700"
          >
            Sign in again
          </Link>
          <button
            type="button"
            onClick={() => setExpiry(null)}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
