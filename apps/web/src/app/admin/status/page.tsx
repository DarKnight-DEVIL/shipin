import type { Metadata } from "next";

import { buildStatusRows } from "@/lib/adminStatus";
import { readDeploymentSignals } from "@/lib/deploymentSignals";
import { readHealthHistory } from "@/lib/healthHistory";

export const metadata: Metadata = {
  title: "Status - ShipIN Admin",
  robots: { index: false, follow: false },
};

// Per request, explicitly. The admin layout reads cookies, which makes the route
// dynamic at runtime, but the build still tried to render it — and each attempt
// sat in a Firestore read that times out slowly, so the *E2E job's* build stalled
// and failed without ever reaching a test. Stated here rather than inferred from
// the layout so the build cannot decide otherwise.
export const dynamic = "force-dynamic";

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
  const { summary, snapshots } = await readHealthHistory(24);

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

      <section className="mt-8 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <h2 className="text-sm font-medium text-slate-200">Last 24 hours</h2>
        {summary.checks === 0 ? (
          <p className="mt-2 text-xs text-slate-400">
            No history yet. The hourly snapshot job runs at :07 and this section
            is empty until its first run lands — it is not reporting an
            all-clear.
          </p>
        ) : (
          <>
            <p className="mt-2 text-xs text-slate-400">
              {summary.degraded} of {summary.checks} hourly checks reported a
              degraded service since{" "}
              {summary.since
                ? new Date(summary.since)
                    .toISOString()
                    .slice(0, 16)
                    .replace("T", " ")
                : "unknown"}{" "}
              UTC. A sample, not an uptime figure: one check per hour cannot see
              a short outage.
            </p>
            <ul className="mt-3 flex flex-wrap gap-1">
              {[...snapshots].reverse().map((snapshot) => (
                <li
                  key={snapshot.at}
                  title={`${snapshot.at}: ${snapshot.status}${snapshot.cronsDegraded ? ", crons stale" : ""}${snapshot.errorsRecent > 0 ? `, ${snapshot.errorsRecent} error(s)` : ""}`}
                  className={`h-4 w-2 rounded-sm ${
                    snapshot.status === "healthy"
                      ? "bg-emerald-500"
                      : "bg-amber-500"
                  }`}
                />
              ))}
            </ul>
          </>
        )}
      </section>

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
