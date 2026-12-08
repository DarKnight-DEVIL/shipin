"use client";

/**
 * Site-wide connection banner.
 *
 * Mounted once in the root layout, so a dropped connection is reported the same
 * way on every surface - marketing pages, the customer app, checkout and admin.
 * It never blocks the page and never discards what is on screen: work stayed
 * where the browser has it, and only the next request needs the network.
 */

import { useEffect, useState } from "react";
import { Wifi, WifiOff } from "lucide-react";

const RECONNECTED_FOR_MS = 4000;

export default function OfflineBanner() {
  const [offline, setOffline] = useState(false);
  const [reconnected, setReconnected] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const goOffline = () => {
      if (timer) clearTimeout(timer);
      setReconnected(false);
      setOffline(true);
    };

    const goOnline = () => {
      setOffline(false);
      setReconnected(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setReconnected(false), RECONNECTED_FOR_MS);
    };

    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);

    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!offline && !reconnected) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex justify-center px-4"
      role="status"
      aria-live="polite"
    >
      <p className="pointer-events-auto flex max-w-md items-center gap-2 rounded-full border border-slate-700 bg-slate-900 px-4 py-2 text-sm text-slate-100 shadow-lg">
        {offline ? (
          <>
            <WifiOff size={15} className="shrink-0 text-amber-400" />
            You&apos;re offline. Pages already open keep their content; saving
            will retry when the connection returns.
          </>
        ) : (
          <>
            <Wifi size={15} className="shrink-0 text-emerald-400" />
            You&apos;re back online.
          </>
        )}
      </p>
    </div>
  );
}
