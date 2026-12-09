"use client";

import { useEffect, useMemo, useState } from "react";
import { Inbox, LayoutList, RefreshCw, Search, Table2 } from "lucide-react";

import DataTable, { type DataTableColumn } from "@/components/admin/DataTable";
import RequestCard from "@/components/admin/RequestCard";
import EmptyState from "@/components/ui/EmptyState";
import { downloadCsv, toCsv } from "@/lib/csv";
import {
  getAdminRequestQueue,
  type AdminRequestFilter,
} from "@/features/admin/client/requestQueueClient";
import type { Request } from "@/types/request";

/**
 * Admin request queue.
 *
 * The filter list mirrors `matchesAdminRequestFilter`, so each chip maps to a
 * real slice of the queue rather than being cosmetic. Results stay ordered by
 * the operational priority the service already computes: quote requests first,
 * then refunds, then anything newly submitted.
 */
const FILTERS: { key: AdminRequestFilter; label: string }[] = [
  { key: null, label: "All" },
  { key: "quote_requested", label: "Needs quote" },
  { key: "refund_requested", label: "Refunds" },
  { key: "submitted", label: "Submitted" },
  { key: "review", label: "Review" },
  { key: "awaiting_payment", label: "Awaiting payment" },
  { key: "paid", label: "Paid" },
  { key: "purchased", label: "Purchased" },
  { key: "warehouse_received", label: "Warehouse" },
  { key: "packed", label: "Packed" },
  { key: "shipped", label: "Shipped" },
  { key: "delivered", label: "Delivered" },
  { key: "rejected", label: "Rejected" },
];

export default function AdminRequestsPage() {
  const [filter, setFilter] = useState<AdminRequestFilter>(null);
  const [search, setSearch] = useState("");
  // Cards stay the default: they carry the rich per-request detail. The table
  // view is for scanning, sorting, multi-select and CSV export.
  const [view, setView] = useState<"cards" | "table">("cards");
  // Column filters for the table view, controlled here so the filter UI and
  // the DataTable pipeline stay in one place.
  const [statusFilter, setStatusFilter] = useState("");
  const [createdAfter, setCreatedAfter] = useState("");
  const columnFilters = useMemo(
    () => ({
      ...(statusFilter ? { status: { equals: statusFilter } } : {}),
      ...(createdAfter ? { created: { min: createdAfter } } : {}),
    }),
    [statusFilter, createdAfter]
  );
  const [requests, setRequests] = useState<Request[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const queue = await getAdminRequestQueue(filter);
        if (cancelled) return;
        setRequests(queue);
        setError(null);
      } catch (loadError) {
        if (cancelled) return;
        console.error("Failed to load the request queue:", loadError);
        setError(
          "Unable to load requests. Check your connection and try again."
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [filter, refreshToken]);

  function reload() {
    setLoading(true);
    setRefreshToken((token) => token + 1);
  }

  function selectFilter(nextFilter: AdminRequestFilter) {
    if (nextFilter === filter) return;
    setLoading(true);
    setFilter(nextFilter);
  }

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();

    if (!needle) return requests;

    return requests.filter(
      (request) =>
        request.id.toLowerCase().includes(needle) ||
        (request.email ?? "").toLowerCase().includes(needle)
    );
  }, [requests, search]);

  const columns: readonly DataTableColumn<Request>[] = [
    {
      key: "id",
      header: "Request",
      value: (request) => request.id,
      render: (request) => (
        <a
          href={`/admin/requests/${request.id}`}
          className="font-medium text-purple-300 underline-offset-2 hover:underline"
        >
          {request.id.slice(0, 8)}
        </a>
      ),
    },
    {
      key: "email",
      header: "Customer",
      value: (request) => request.email ?? "",
    },
    { key: "status", header: "Status", value: (request) => request.status },
    {
      key: "items",
      header: "Items",
      value: (request) => request.items?.length ?? 0,
    },
    {
      key: "total",
      header: "Total",
      value: (request) =>
        typeof request.quote?.breakdown?.grandTotal === "number"
          ? request.quote.breakdown.grandTotal
          : null,
      render: (request) =>
        typeof request.quote?.breakdown?.grandTotal === "number"
          ? `$${request.quote.breakdown.grandTotal.toFixed(2)}`
          : "-",
    },
    {
      key: "created",
      header: "Created",
      value: (request) => request.createdAt?.toMillis() ?? 0,
      render: (request) =>
        request.createdAt?.toDate
          ? request.createdAt.toDate().toLocaleDateString()
          : "-",
    },
  ];

  const exportQueueCsv = (selectedIds: string[]) => {
    const exportRows =
      selectedIds.length > 0
        ? visible.filter((request) => selectedIds.includes(request.id))
        : visible;
    const csv = toCsv(
      ["Request ID", "Customer", "Status", "Items", "Total", "Created"],
      exportRows.map((request) => [
        request.id,
        request.email ?? "",
        request.status,
        request.items?.length ?? 0,
        typeof request.quote?.breakdown?.grandTotal === "number"
          ? request.quote.breakdown.grandTotal.toFixed(2)
          : "",
        request.createdAt?.toDate
          ? request.createdAt.toDate().toISOString()
          : "",
      ])
    );
    downloadCsv(
      `shipin-requests-${new Date().toISOString().slice(0, 10)}.csv`,
      csv
    );
  };

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-white">Requests</h1>
          <p className="mt-2 text-sm text-slate-400">
            Quote, purchase and ship customer requests. Items needing attention
            are listed first.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Queue view"
            className="inline-flex overflow-hidden rounded-xl border border-slate-800"
          >
            <button
              type="button"
              onClick={() => setView("cards")}
              aria-pressed={view === "cards"}
              className={`inline-flex items-center gap-2 px-3 py-2 text-sm transition ${
                view === "cards"
                  ? "bg-purple-600 text-white"
                  : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              <LayoutList size={16} />
              Cards
            </button>
            <button
              type="button"
              onClick={() => setView("table")}
              aria-pressed={view === "table"}
              className={`inline-flex items-center gap-2 px-3 py-2 text-sm transition ${
                view === "table"
                  ? "bg-purple-600 text-white"
                  : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              <Table2 size={16} />
              Table
            </button>
          </div>
          <button
            type="button"
            onClick={reload}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-800 px-4 py-2 text-sm text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              size={16}
              className={loading ? "animate-spin" : undefined}
            />
            Refresh
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-4 py-2 text-sm text-slate-400 focus-within:border-purple-500">
          <Search size={16} />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by email or request ID"
            aria-label="Search requests"
            className="w-64 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
        </label>

        <div className="flex flex-wrap gap-2">
          {FILTERS.map((option) => {
            const active = option.key === filter;

            return (
              <button
                key={option.label}
                type="button"
                onClick={() => selectFilter(option.key)}
                aria-pressed={active}
                className={
                  active
                    ? "rounded-full px-3 py-1.5 text-xs font-medium transition bg-purple-600 text-white"
                    : "rounded-full px-3 py-1.5 text-xs font-medium transition bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-white"
                }
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {error ? (
        <EmptyState
          icon={<Inbox size={26} />}
          title="Requests unavailable"
          description={error}
          action={
            <button
              type="button"
              onClick={reload}
              className="rounded-xl bg-purple-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-purple-500"
            >
              Try again
            </button>
          }
        />
      ) : loading && requests.length === 0 ? (
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((key) => (
            <div
              key={key}
              className="h-56 animate-pulse rounded-2xl border border-slate-800 bg-slate-900"
            />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<Inbox size={26} />}
          title={search ? "No matching requests" : "Nothing in this queue"}
          description={
            search
              ? "No request matches that email or ID. Clear the search to see the full queue."
              : "Requests appear here as soon as a customer submits them."
          }
        />
      ) : view === "table" ? (
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-slate-400">
              Status
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-purple-500 focus:outline-none"
              >
                <option value="">All statuses</option>
                {FILTERS.filter((option) => option.key).map((option) => (
                  <option
                    key={option.key as string}
                    value={option.key as string}
                  >
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-400">
              Created from
              <input
                type="date"
                value={createdAfter}
                onChange={(event) => setCreatedAfter(event.target.value)}
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white focus:border-purple-500 focus:outline-none"
              />
            </label>
            {(statusFilter || createdAfter) && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("");
                  setCreatedAfter("");
                }}
                className="text-xs text-slate-400 underline-offset-2 hover:text-white hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>
          <DataTable<Request>
            rows={visible}
            getId={(request) => request.id}
            columns={columns}
            searchPlaceholder="Search by email or request ID"
            columnFilters={columnFilters}
            selectable
            exportable={false}
            emptyState={
              <p className="px-4 py-8 text-center text-sm text-slate-400">
                Nothing matches.
              </p>
            }
            bulkActions={(selectedIds) => (
              <button
                type="button"
                onClick={() => exportQueueCsv(selectedIds)}
                className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-purple-500"
              >
                Export selected CSV
              </button>
            )}
          />
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((request) => (
            <RequestCard key={request.id} request={request} />
          ))}
        </div>
      )}
    </div>
  );
}
