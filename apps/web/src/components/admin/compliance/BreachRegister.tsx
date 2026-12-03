"use client";

/**
 * Breach register — the admin surface for the DPDP Rule 7 clocks.
 *
 * The register lives in `dataBreaches`; status comes from `breachFilingStatus`
 * on the server, so this screen never re-derives a deadline. It lists every
 * recorded breach and lets an admin record the three filings the policy
 * promises: the Board (initial and detailed), CERT-In for a cyber incident,
 * and the notice to affected Data Principals.
 */

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  WifiOff,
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

type LoadFailure = {
  title: string;
  hint: string;
  signIn: boolean;
};

const FIELD_CLASS =
  "mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-red-400";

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

/**
 * Say what happened and what the reader can do. A 401/403 is the only case
 * where the fix is on the account rather than the network, so it gets its own
 * copy and a way back.
 */
function describeLoadError(error: unknown): LoadFailure {
  if (error instanceof AdminApiError) {
    if (error.status === 401 || error.status === 403) {
      return {
        title: "This account cannot read the breach register.",
        hint: `The admin API rejected the request (${error.status}). If your admin role was removed, ask an owner to restore it. Otherwise sign in again and approve the second factor if prompted. Anything typed into an open filing form is kept on this device.`,
        signIn: true,
      };
    }

    if (error.status >= 500) {
      return {
        title: "The register could not be loaded.",
        hint: `The server returned ${error.status}. Retrying will not change that by itself — check the API logs, then try again. (${error.message})`,
        signIn: false,
      };
    }

    return {
      title: "The register could not be loaded.",
      hint: error.message,
      signIn: false,
    };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return {
      title: "You are offline.",
      hint: "The register is fetched from the admin API, so it cannot be read without a connection. Reconnect and it will retry automatically; nothing on screen has been lost.",
      signIn: false,
    };
  }

  return {
    title: "The register could not be loaded.",
    hint: "The request did not reach the server. Check your connection and try again; if it keeps failing, the admin API may be down.",
    signIn: false,
  };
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
  const [failure, setFailure] = useState<LoadFailure | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const fetchBreaches = useCallback(async () => {
    const response = await adminApi<BreachListResponse>(
      "/api/compliance/breach"
    );
    return response.breaches ?? [];
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setElapsed(0);
    setFailure(null);

    try {
      setBreaches(await fetchBreaches());
    } catch (requestError) {
      setFailure(describeLoadError(requestError));
    } finally {
      setLoading(false);
    }
  }, [fetchBreaches]);

  // The mount fetch is a promise chain rather than `load()`: calling a
  // state-setting function synchronously in an effect is a cascading render.
  useEffect(() => {
    fetchBreaches()
      .then(setBreaches)
      .catch((requestError) => {
        setFailure(describeLoadError(requestError));
      })
      .finally(() => setLoading(false));
  }, [fetchBreaches]);

  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => {
      setOffline(false);
      void load();
    };

    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);

    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, [load]);

  // Slow connections get an honest elapsed count instead of a frozen spinner.
  useEffect(() => {
    if (!loading) return;

    const timer = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => clearInterval(timer);
  }, [loading]);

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
          onClick={() => {
            setLoading(true);
            void load();
          }}
          disabled={loading}
          className="flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw size={15} />
          Refresh
        </button>
      </header>

      {notice ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 size={16} />
            {notice}
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded-lg bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/20"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {offline ? (
        <p className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <WifiOff size={16} />
          You are offline. The list keeps what was last loaded; recording a
          filing needs a connection, and will retry when you reconnect.
        </p>
      ) : null}

      {overdueCount > 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {overdueCount} breach{overdueCount === 1 ? "" : "es"} show an
          outstanding or overdue filing. An overdue flag means the register has
          no record of the filing — enter it if it happened.
        </p>
      ) : null}

      {loading ? (
        <div aria-busy="true" aria-live="polite" className="space-y-4">
          <p className="text-sm text-slate-400">
            Loading breaches…
            {elapsed >= 4
              ? ` Still working (${elapsed}s). The register is read from the admin API, so a slow connection can take a few seconds.`
              : ""}
          </p>
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <div className="h-3 w-40 rounded bg-slate-800" />
              <div className="mt-3 h-3 w-3/4 rounded bg-slate-800" />
              <div className="mt-4 flex gap-2">
                <div className="h-6 w-32 rounded-full bg-slate-800" />
                <div className="h-6 w-24 rounded-full bg-slate-800" />
              </div>
            </div>
          ))}
        </div>
      ) : failure ? (
        <div className="space-y-4 rounded-2xl border border-rose-500/30 bg-rose-500/5 p-5">
          <h2 className="text-base font-semibold text-rose-200">
            {failure.title}
          </h2>
          <p className="max-w-2xl text-sm text-slate-300">{failure.hint}</p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void load();
              }}
              className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              Try again
            </button>
            {failure.signIn ? (
              <>
                <a
                  href="/login?next=%2Fadmin%2Fcompliance%2Fbreaches"
                  className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700"
                >
                  Sign in again
                </a>
                <a
                  href="/dashboard"
                  className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-semibold text-slate-300 transition hover:bg-slate-800"
                >
                  Go to my dashboard
                </a>
              </>
            ) : null}
          </div>
        </div>
      ) : breaches.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <CheckCircle2 size={18} className="text-emerald-400" />
            No breaches recorded
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">
            This is the state you want. When an incident is discovered, record
            it immediately with{" "}
            <code className="text-slate-300">POST /api/compliance/breach</code>{" "}
            — that fixes the 72-hour Board and six-hour CERT-In clocks — then
            refresh this page to record each filing as it happens.
          </p>
        </div>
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
                  onSaved={async (message) => {
                    setNotice(message);
                    setOpenId(null);
                    setLoading(true);
                    await load();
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

type TimestampField =
  | "boardIntimatedAt"
  | "boardDetailedReportAt"
  | "principalsNotifiedAt"
  | "certInReportedAt";

// Only the four timestamps are kept on the device. Free-text notes can contain
// personal data and must not outlive the form, so they are never persisted.
type FilingDraft = Record<TimestampField, string>;

function draftKeyFor(breachId: string): string {
  return `shipin:breach-filing-draft:${breachId}`;
}

/**
 * A filing typed but not yet saved survives a session timeout, a reload or a
 * closed tab. Only the draft fields live here — nothing is sent until Save.
 */
function readDraft(key: string): FilingDraft | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FilingDraft>;

    return {
      boardIntimatedAt: String(parsed.boardIntimatedAt ?? ""),
      boardDetailedReportAt: String(parsed.boardDetailedReportAt ?? ""),
      principalsNotifiedAt: String(parsed.principalsNotifiedAt ?? ""),
      certInReportedAt: String(parsed.certInReportedAt ?? ""),
    };
  } catch {
    return null;
  }
}

function clearDraft(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Private mode or a full quota: losing a draft must not fail the save.
  }
}

/** A pictured filing time cannot be in the future; that is almost always a typo. */
function timestampError(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Enter a valid date and time.";
  if (date.getTime() > Date.now() + 60_000) {
    return "This time is in the future. Record when the filing happened.";
  }
  return null;
}

function FilingForm({
  breach,
  onSaved,
}: {
  breach: BreachRegisterEntry;
  onSaved: (message: string) => Promise<void>;
}) {
  const draftKey = draftKeyFor(breach.id);
  const [draft] = useState(() => readDraft(draftKey));

  const [boardIntimatedAt, setBoardIntimatedAt] = useState(
    draft?.boardIntimatedAt ||
      toLocalInput(breach.filing?.boardIntimatedAt ?? null)
  );
  const [boardDetailedReportAt, setBoardDetailedReportAt] = useState(
    draft?.boardDetailedReportAt ||
      toLocalInput(breach.filing?.boardDetailedReportAt ?? null)
  );
  const [principalsNotifiedAt, setPrincipalsNotifiedAt] = useState(
    draft?.principalsNotifiedAt ||
      toLocalInput(breach.filing?.principalsNotifiedAt ?? null)
  );
  const [certInReportedAt, setCertInReportedAt] = useState(
    draft?.certInReportedAt ||
      toLocalInput(breach.filing?.certInReportedAt ?? null)
  );
  const [boardExtensionGranted, setBoardExtensionGranted] = useState(
    breach.filing?.boardExtensionGranted ?? false
  );
  const [notes, setNotes] = useState(breach.filing?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<TimestampField, string>>
  >({});

  // Keep the draft current without a "save draft" button to forget.
  useEffect(() => {
    try {
      window.localStorage.setItem(
        draftKey,
        JSON.stringify({
          boardIntimatedAt,
          boardDetailedReportAt,
          principalsNotifiedAt,
          certInReportedAt,
        } satisfies FilingDraft)
      );
    } catch {
      // Same as clearDraft: a storage failure only costs the draft.
    }
  }, [
    draftKey,
    boardIntimatedAt,
    boardDetailedReportAt,
    principalsNotifiedAt,
    certInReportedAt,
  ]);

  async function save() {
    if (saving) return;

    setFormError(null);

    const values: Record<TimestampField, string> = {
      boardIntimatedAt,
      boardDetailedReportAt,
      principalsNotifiedAt,
      certInReportedAt,
    };

    const errors: Partial<Record<TimestampField, string>> = {};
    for (const [field, value] of Object.entries(values) as [
      TimestampField,
      string,
    ][]) {
      const message = timestampError(value);
      if (message) errors[field] = message;
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError("Fix the highlighted time before saving.");
      return;
    }
    setFieldErrors({});

    const filing: Record<string, string | boolean> = {};
    for (const [field, value] of Object.entries(values) as [
      TimestampField,
      string,
    ][]) {
      if (value) filing[field] = new Date(value).toISOString();
    }
    // Unticking a recorded extension has to write `false`: omitting the field
    // would leave the old grant in place and keep the 72-hour clock paused.
    if (boardExtensionGranted || breach.filing?.boardExtensionGranted) {
      filing.boardExtensionGranted = boardExtensionGranted;
    }
    if (notes.trim()) {
      filing.notes = notes.trim();
    }

    if (Object.keys(filing).length === 0) {
      setFormError(
        "Enter at least one filing time or a note before saving — an empty save would leave the clocks unchanged."
      );
      return;
    }

    try {
      setSaving(true);
      await adminApi("/api/compliance/breach", {
        method: "PATCH",
        body: { breachId: breach.id, filing },
      });
      clearDraft(draftKey);
      toast.success("Filing recorded.");
      await onSaved(
        `Filing recorded for “${breach.description}”. The status chips above now include it; record any remaining filing when it happens.`
      );
    } catch (error) {
      // The draft stays in storage on purpose: a rejected request, an expired
      // session or an MFA challenge must not cost what was typed.
      const message =
        error instanceof AdminApiError && error.status === 401
          ? "Your session has expired. The filing is still saved on this device — sign in again and it will be here."
          : error instanceof AdminApiError && error.code === "MFA_REQUIRED"
            ? "A second factor is required. Enter a code from the banner at the top, then save again; this form keeps your entries."
            : error instanceof AdminApiError
              ? error.message
              : "Could not record the filing. Your entries are still here — try again.";

      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  function field(
    label: string,
    value: string,
    onChange: (next: string) => void,
    key: TimestampField,
    disabled = false
  ) {
    const error = fieldErrors[key];

    return (
      <label className="text-xs font-medium text-slate-400">
        {label}
        <input
          type="datetime-local"
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            if (error) {
              setFieldErrors((current) => ({ ...current, [key]: undefined }));
            }
          }}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${key}-error` : undefined}
          className={`${FIELD_CLASS} ${
            error ? "border-rose-500" : ""
          } disabled:cursor-not-allowed disabled:opacity-40`}
        />
        {error ? (
          <span
            id={`${key}-error`}
            className="mt-1 block text-[11px] font-normal text-rose-400"
          >
            {error}
          </span>
        ) : null}
      </label>
    );
  }

  return (
    <div className="mt-4 space-y-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {field(
          "Board intimation (r.7(2)(a))",
          boardIntimatedAt,
          setBoardIntimatedAt,
          "boardIntimatedAt"
        )}
        {field(
          "Board detailed report (r.7(2)(b))",
          boardDetailedReportAt,
          setBoardDetailedReportAt,
          "boardDetailedReportAt"
        )}
        {field(
          "Affected people notified (r.7(1))",
          principalsNotifiedAt,
          setPrincipalsNotifiedAt,
          "principalsNotifiedAt"
        )}
        <div>
          {field(
            "CERT-In reported",
            certInReportedAt,
            setCertInReportedAt,
            "certInReportedAt",
            !breach.cyberIncident
          )}
          {!breach.cyberIncident ? (
            <span className="mt-1 block text-[11px] text-slate-500">
              Only a breach marked as a cyber incident has a CERT-In duty.
            </span>
          ) : null}
        </div>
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
          className={`${FIELD_CLASS} resize-none`}
        />
      </label>

      {formError ? (
        <p role="alert" className="text-xs text-rose-400">
          {formError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[11px] text-slate-500">
          Filing times are kept on this device until you record the filing, so a
          session timeout will not lose them. Notes are not stored.
        </p>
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
