import type { Metadata } from "next";

import { buildStatusRows } from "@/lib/adminStatus";
import { readDeploymentSignals } from "@/lib/deploymentSignals";

export const metadata: Metadata = {
  title: "Status - ShipIN Admin",
  robots: { index: false, follow: false },
};

/**
 * Operator status view.
 *
 * Deliberately not a public status page: it shows the raw health payload,
 * including the things health folds into `degraded` that are not outages. The
 * classification lives in `lib/adminStatus.ts` so it can be tested without
 * rendering.
 *
 * The admin layout already gates this route server-side (signed page session +
 * `role === "admin"` re-read from Firestore), so nothing here repeats that
 * check — but nothing here is served to a non-admin either, because the gate
 * runs before this component exists.
 */
export default async function AdminStatusPage() {
  // In-process: a Worker cannot fetch its own hostname, which is how the first
  // version of this page silently rendered nothing.
  const rows = buildStatusRows(await readDeploymentSignals());

  const tone: Record<string, string> = {
    ok: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
    warn: "border-amber-500/40 bg-amber-500/10 text-amber-200",
    pending: "border-sky-500/40 bg-sky-500/10 text-sky-200",
    info: "border-slate-500/40 bg-slate-500/10 text-slate-200",
  };

  return (
    <div className="mx-auto max-w-4xl px-6 py-10">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold text-white">Deployment status</h1>
        <p className="mt-2 text-sm text-slate-400">
          Read on every load from the same sources{" "}
          <code className="rounded bg-slate-800 px-1.5 py-0.5">
            /api/health
          </code>{" "}
          derives its verdict from — the ones the deploy gate and the cron
          watchdog act on. It is read in-process: a Worker cannot fetch its own
          hostname, and an earlier version of this page silently proved it. An
          operator view, not a customer status page, and no uptime promise.
        </p>
      </header>

      <ul className="space-y-3">
        {rows.map((row) => (
          <li
            key={row.label}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-medium text-slate-200">
                {row.label}
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs ${tone[row.state] ?? tone.info}`}
              >
                {row.value}
              </span>
            </div>
            {row.detail ? (
              <p className="mt-2 text-xs text-slate-400">{row.detail}</p>
            ) : null}
          </li>
        ))}
      </ul>

      <p className="mt-8 text-xs text-slate-500">
        Reload to refresh. For history and alerting, Sentry and{" "}
        <code className="rounded bg-slate-800 px-1 py-0.5">
          docs/monitoring.md
        </code>{" "}
        are the sources of truth; this page only shows the present.
      </p>
    </div>
  );
}
