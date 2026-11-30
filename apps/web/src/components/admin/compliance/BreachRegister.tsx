"use client";

/**
 * Breach register — the admin surface for the DPDP Rule 7 clocks.
 *
 * The register itself lives in `dataBreaches` and its status is computed by
 * `breachFilingStatus` on the server, so this screen never re-derives a
 * deadline. It lists every recorded breach and lets an admin record the three
 * filings the policy promises: the Board (initial and detailed), CERT-In for a
 * cyber incident, and the notice to affected Data Principals.
 */

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";

import { AdminApiError, adminApi } from "@/lib/adminApiClient";

type Severity = "low" | "medium" | "high" | "critical";

type SerializedFiling = {
  principalsNotifiedAt: string | null;
  boardIntimatedAt: string | null;
  boardDetailedReportAt: string | null;
  boardExtensionGranted: boolean;
  certInReportedAt: string | null;
  notes: string | null;
};

type FilingStatus = {
  hoursUntilBoardReport: number;
  boardReportOverdue: boolean;
  certInOverdue: boolean;
  principalsNotified: boolean;
  boardDetailedReportFiled: boolean;
  complete: boolean;
};

export type BreachRegisterEntry = {
  id: string;
  severity: Severity;
  description: string;
  status: string;
  cyberIncident: boolean;
  affectedCategories: string[];
  estimatedAffectedUsers: number;
  discoveredAt: string;
  boardReportDueAt: string | null;
  certInReportDueAt: string | null;
  filing: SerializedFiling | null;
  filingStatus: FilingStatus;
};

type BreachListResponse = {
  success: boolean;
  breaches: BreachRegisterEntry[];
};

const SEVERITY_STYLES: Record<Severity, string> = {
  low: "border-slate-600 bg-slate-800 text-slate-300",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  high: "border-orange-500/40 bg-orange-500/10 text-orange-300",
  critical: "border-rose-500/40 bg-rose-500/10 text-rose-300",
};

function formatDateTime(value: string | null): string {
  if (!value) return "not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "not recorded";
  return date.toLocaleString();
}

/** ISO timestamp -> the local `datetime-local` input value, no timezone suffix. */
function toLocalInput(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function Chip({
  tone,
  children,
}: {
  tone: "ok" | "warn" | "danger" | "muted";
  children: React.ReactNode;
}) {
  const styles = {
    ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    warn: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    danger: "border-rose-500/30 bg-rose-500/10 text-rose-300",
    muted: "border-slate-700 bg-slate-800/60 text-slate-400",
  }[tone];

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${styles}`}
    >
      {children}
    </span>
  );
}

function boardReportChip(status: FilingStatus) {
  if (status.boardDetailedReportFiled) {
    return (
      <Chip tone="ok">
        <CheckCircle2 size={13} /> Board report filed
      </Chip>
    );
  }
  if (status.boardReportOverdue) {
    return (
      <Chip tone="danger">
        <AlertTriangle size={13} /> Board report overdue
      </Chip>
    );
  }
  return (
    <Chip tone="warn">
      <Clock size={13} /> Board report due in{" "}
      {Math.max(0, status.hoursUntilBoardReport).toFixed(1)}h
    </Chip>
  );
}

function certInChip(breach: BreachRegisterEntry) {
  if (!breach.cyberIncident) {
    return <Chip tone="muted">No CERT-In duty</Chip>;
  }
  if (breach.filing?.certInReportedAt) {
    return (
      <Chip tone="ok">
        <CheckCircle2 size={13} /> CERT-In reported
      </Chip>
    );
  }
  if (breach.filingStatus.certInOverdue) {
    return (
      <Chip tone="danger">
        <AlertTriangle size={13} /> CERT-In overdue
      </Chip>
    );
  }
  return (
    <Chip tone="warn">
      <Clock size={13} /> CERT-In due within 6h
    </Chip>
  );
}

export default function BreachRegister() {
  const [breaches, setBreaches] = useState<BreachRegisterEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const fetchBreaches = useCallback(async () => {
    const response = await adminApi<BreachListResponse>(
      "/api/compliance/breach"
    );
    return response.breaches ?? [];
  }, []);

  useEffect(() => {
    let cancelled = false;

    fetchBreaches()
      .then((items) => {
        if (!cancelled) setBreaches(items);
      })
      .catch((requestError) => {
        if (!cancelled) {
          setError(
            requestError instanceof AdminApiError
              ? requestError.message
              : "Could not load the breach register."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fetchBreaches]);

  const refresh = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      setBreaches(await fetchBreaches());
    } catch (requestError) {
      setError(
        requestError instanceof AdminApiError
          ? requestError.message
          : "Could not load the breach register."
      );
    } finally {
      setLoading(false);
    }
  }, [fetchBreaches]);

  const overdueCount = breaches.filter(
    (breach) =>
      breach.filingStatus.boardReportOverdue ||
      breach.filingStatus.certInOverdue
  ).length;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-white">
            <ShieldAlert size={22} className="text-red-400" />
            Breach register
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">
            Every recorded personal data breach, with the Rule 7 clocks fixed
            when it was recorded. Recording a filing here is what the published
            procedure points at, so record the time it happened rather than the
            time you remember it.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw size={15} />
          Refresh
        </button>
      </header>

      {overdueCount > 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {overdueCount} breach{overdueCount === 1 ? "" : "es"} show an
          outstanding or overdue filing. An overdue flag means the register has
          no record of the filing — enter it if it happened.
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-slate-400">Loading breaches…</p>
      ) : error ? (
        <div className="space-y-3">
          <p className="text-sm text-rose-400">{error}</p>
          <button
            type="button"
            onClick={() => void refresh()}
            className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-700"
          >
            Try again
          </button>
        </div>
      ) : breaches.length === 0 ? (
        <p className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-6 text-sm text-slate-400">
          No breaches recorded. Record one with{" "}
          <code className="text-slate-300">POST /api/compliance/breach</code> as
          soon as an incident is discovered.
        </p>
      ) : (
        <ul className="space-y-4">
          {breaches.map((breach) => (
            <li
              key={breach.id}
              className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-1 text-xs font-semibold uppercase tracking-wide ${SEVERITY_STYLES[breach.severity]}`}
                  >
                    {breach.severity}
                  </span>
                  <span className="text-xs text-slate-500">
                    {breach.status}
                  </span>
                  {breach.cyberIncident ? (
                    <span className="text-xs text-slate-400">
                      cyber incident
                    </span>
                  ) : null}
                  <span className="text-xs text-slate-500">
                    discovered {formatDateTime(breach.discoveredAt)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setOpenId(openId === breach.id ? null : breach.id)
                  }
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
                  aria-expanded={openId === breach.id}
                >
                  {openId === breach.id ? "Close" : "Record filings"}
                </button>
              </div>

              <p className="mt-3 text-sm text-slate-200">
                {breach.description}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {breach.estimatedAffectedUsers} affected ·{" "}
                {breach.affectedCategories.join(", ") ||
                  "categories not recorded"}
              </p>

              <div className="mt-4 flex flex-wrap gap-2">
                {boardReportChip(breach.filingStatus)}
                {certInChip(breach)}
                {breach.filingStatus.principalsNotified ? (
                  <Chip tone="ok">
                    <CheckCircle2 size={13} /> People notified
                  </Chip>
                ) : (
                  <Chip tone="warn">
                    <AlertTriangle size={13} /> People not notified
                  </Chip>
                )}
                {breach.filingStatus.complete ? (
                  <Chip tone="ok">Filings complete</Chip>
                ) : null}
              </div>

              <dl className="mt-4 grid gap-2 text-xs text-slate-400 sm:grid-cols-2">
                <div>
                  <dt className="text-slate-500">Board report due</dt>
                  <dd>{formatDateTime(breach.boardReportDueAt)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">CERT-In report due</dt>
                  <dd>
                    {breach.cyberIncident
                      ? formatDateTime(breach.certInReportDueAt)
                      : "not applicable"}
                  </dd>
                </div>
              </dl>

              {openId === breach.id ? (
                <FilingForm
                  key={breach.id}
                  breach={breach}
                  onSaved={async () => {
                    setOpenId(null);
                    await refresh();
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FilingForm({
  breach,
  onSaved,
}: {
  breach: BreachRegisterEntry;
  onSaved: () => Promise<void>;
}) {
  const [boardIntimatedAt, setBoardIntimatedAt] = useState(
    toLocalInput(breach.filing?.boardIntimatedAt ?? null)
  );
  const [boardDetailedReportAt, setBoardDetailedReportAt] = useState(
    toLocalInput(breach.filing?.boardDetailedReportAt ?? null)
  );
  const [principalsNotifiedAt, setPrincipalsNotifiedAt] = useState(
    toLocalInput(breach.filing?.principalsNotifiedAt ?? null)
  );
  const [certInReportedAt, setCertInReportedAt] = useState(
    toLocalInput(breach.filing?.certInReportedAt ?? null)
  );
  const [boardExtensionGranted, setBoardExtensionGranted] = useState(
    breach.filing?.boardExtensionGranted ?? false
  );
  const [notes, setNotes] = useState(breach.filing?.notes ?? "");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (saving) return;

    const filing: Record<string, string | boolean> = {};

    if (boardIntimatedAt) {
      filing.boardIntimatedAt = new Date(boardIntimatedAt).toISOString();
    }
    if (boardDetailedReportAt) {
      filing.boardDetailedReportAt = new Date(
        boardDetailedReportAt
      ).toISOString();
    }
    if (principalsNotifiedAt) {
      filing.principalsNotifiedAt = new Date(
        principalsNotifiedAt
      ).toISOString();
    }
    if (certInReportedAt) {
      filing.certInReportedAt = new Date(certInReportedAt).toISOString();
    }
    if (boardExtensionGranted) {
      filing.boardExtensionGranted = true;
    }
    if (notes.trim()) {
      filing.notes = notes.trim();
    }

    if (Object.keys(filing).length === 0) {
      toast.error("Enter at least one filing before saving.");
      return;
    }

    try {
      setSaving(true);
      await adminApi("/api/compliance/breach", {
        method: "PATCH",
        body: { breachId: breach.id, filing },
      });
      toast.success("Filing recorded.");
      await onSaved();
    } catch (error) {
      toast.error(
        error instanceof AdminApiError
          ? error.message
          : "Could not record the filing."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 space-y-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-slate-400">
          Board intimation (r.7(2)(a))
          <input
            type="datetime-local"
            value={boardIntimatedAt}
            onChange={(event) => setBoardIntimatedAt(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-red-400"
          />
        </label>

        <label className="text-xs font-medium text-slate-400">
          Board detailed report (r.7(2)(b))
          <input
            type="datetime-local"
            value={boardDetailedReportAt}
            onChange={(event) => setBoardDetailedReportAt(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-red-400"
          />
        </label>

        <label className="text-xs font-medium text-slate-400">
          Affected people notified (r.7(1))
          <input
            type="datetime-local"
            value={principalsNotifiedAt}
            onChange={(event) => setPrincipalsNotifiedAt(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-red-400"
          />
        </label>

        <label className="text-xs font-medium text-slate-400">
          CERT-In reported
          <input
            type="datetime-local"
            value={certInReportedAt}
            onChange={(event) => setCertInReportedAt(event.target.value)}
            disabled={!breach.cyberIncident}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-red-400 disabled:cursor-not-allowed disabled:opacity-40"
          />
          {!breach.cyberIncident ? (
            <span className="mt-1 block text-[11px] text-slate-500">
              Only a breach marked as a cyber incident has a CERT-In duty.
            </span>
          ) : null}
        </label>
      </div>

      <label className="flex items-center gap-2 text-xs text-slate-400">
        <input
          type="checkbox"
          checked={boardExtensionGranted}
          onChange={(event) => setBoardExtensionGranted(event.target.checked)}
          className="h-4 w-4 rounded border-slate-600 bg-slate-900"
        />
        The Board allowed longer than 72 hours in writing
      </label>

      <label className="block text-xs font-medium text-slate-400">
        Notes
        <textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={2}
          placeholder="Acknowledgement reference, who filed, anything the register should keep."
          className="mt-1 w-full resize-none rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-red-400"
        />
      </label>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save filings"}
        </button>
      </div>
    </div>
  );
}
