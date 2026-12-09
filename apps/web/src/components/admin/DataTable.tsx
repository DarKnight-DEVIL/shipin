"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Download, Search } from "lucide-react";
import { downloadCsv, toCsv } from "@/lib/csv";

/**
 * Reusable admin data table.
 *
 * The admin area had two hand-rolled list surfaces (the requests card grid
 * with its own filter chips and search, and the users page with a raw table
 * and a search box) and no shared table at all. This component is the shared
 * one: column config, client-side search and sorting, pagination, row
 * selection with a bulk bar, and CSV export.
 *
 * Selection and export are deliberately client-side only: the bulk bar takes
 * whatever actions the consumer passes, and none of them write to the server
 * unless the consumer wires that explicitly. Nothing here touches a
 * money-path endpoint on its own.
 */

export type DataTableColumn<T> = {
  /** Stable key; also the sort identity. */
  key: string;
  header: string;
  /**
   * Plain value used for sorting, search and CSV export. Columns without one
   * are display-only (not sortable, not searchable, not exported).
   */
  value?: (row: T) => string | number | null | undefined;
  render?: (row: T) => ReactNode;
  className?: string;
};

type SortDirection = "asc" | "desc";

/**
 * A per-column filter. `equals` is an exact (case-insensitive) match for
 * enums like status; `min`/`max` bound numeric or timestamp values. All three
 * combine with AND, and compose with the global search.
 */
export type DataTableColumnFilter = {
  equals?: string;
  min?: number | string;
  max?: number | string;
};

export type DataTableProps<T> = {
  rows: T[];
  getId: (row: T) => string;
  columns: readonly DataTableColumn<T>[];
  searchPlaceholder?: string;
  initialSort?: { key: string; direction: SortDirection };
  pageSize?: number;
  /** Renders the selection column and the bulk bar. */
  selectable?: boolean;
  /**
   * Rendered inside the bulk bar when a selection exists. Receives the
   * selected ids and a reset callback.
   */
  bulkActions?: (
    selectedIds: string[],
    clearSelection: () => void
  ) => ReactNode;
  /** Adds a CSV export button over the visible (filtered, sorted) rows. */
  exportable?: boolean;
  csvFileName?: string;
  /**
   * Per-column filters keyed by column key, controlled by the consumer so a
   * page can bind its own UI (status dropdowns, date ranges) to them.
   */
  columnFilters?: Record<string, DataTableColumnFilter>;
  emptyState?: ReactNode;
};

export default function DataTable<T>({
  rows,
  getId,
  columns,
  searchPlaceholder = "Search",
  initialSort,
  pageSize = 25,
  selectable = false,
  bulkActions,
  exportable = false,
  csvFileName = "export.csv",
  columnFilters,
  emptyState,
}: DataTableProps<T>) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{
    key: string;
    direction: SortDirection;
  } | null>(initialSort ?? null);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const valueColumns = useMemo(
    () => columns.filter((column) => column.value !== undefined),
    [columns]
  );

  const filtered = useMemo(() => {
    let candidate = rows;

    // Column filters first: they are the precise cut (status = X, created
    // after Y); the global search then narrows across columns on top.
    if (columnFilters) {
      const active = Object.entries(columnFilters).filter(([, filter]) =>
        Boolean(
          filter.equals?.trim() ||
          filter.min !== undefined ||
          filter.max !== undefined
        )
      );
      if (active.length > 0) {
        candidate = candidate.filter((row) =>
          active.every(([key, filter]) => {
            const column = columns.find((c) => c.key === key);
            if (!column?.value) return true;
            const value = column.value(row);

            if (filter.equals?.trim()) {
              if (
                String(value ?? "").toLowerCase() !==
                filter.equals.toLowerCase()
              ) {
                return false;
              }
            }
            if (filter.min !== undefined) {
              const minValue =
                typeof filter.min === "number"
                  ? filter.min
                  : Number(filter.min);
              const numeric = typeof value === "number" ? value : Number(value);
              if (Number.isFinite(numeric) && numeric < minValue) return false;
              if (
                !Number.isFinite(numeric) &&
                String(value ?? "") < String(filter.min)
              ) {
                return false;
              }
            }
            if (filter.max !== undefined) {
              const maxValue =
                typeof filter.max === "number"
                  ? filter.max
                  : Number(filter.max);
              const numeric = typeof value === "number" ? value : Number(value);
              if (Number.isFinite(numeric) && numeric > maxValue) return false;
              if (
                !Number.isFinite(numeric) &&
                String(value ?? "") > String(filter.max)
              ) {
                return false;
              }
            }
            return true;
          })
        );
      }
    }

    const needle = search.trim().toLowerCase();
    if (!needle) return candidate;
    return candidate.filter((row) =>
      valueColumns.some((column) =>
        String(column.value?.(row) ?? "")
          .toLowerCase()
          .includes(needle)
      )
    );
  }, [rows, search, valueColumns, columnFilters, columns]);

  const sorted = useMemo(() => {
    if (!sort) return filtered;
    const column = columns.find((c) => c.key === sort.key);
    if (!column?.value) return filtered;
    const factor = sort.direction === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const av = column.value?.(a) ?? "";
      const bv = column.value?.(b) ?? "";
      if (typeof av === "number" && typeof bv === "number") {
        return (av - bv) * factor;
      }
      return String(av).localeCompare(String(bv)) * factor;
    });
  }, [filtered, sort, columns]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const visible = useMemo(
    () => sorted.slice(safePage * pageSize, (safePage + 1) * pageSize),
    [sorted, safePage, pageSize]
  );

  const visibleIds = visible.map(getId);
  const selectedVisibleCount = visibleIds.filter((id) =>
    selected.has(id)
  ).length;
  const allVisibleSelected =
    visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;

  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  };

  const toggleRow = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const clearSelection = () => setSelected(new Set());

  const sortButtonProps = (key: string) => {
    const active = sort?.key === key;
    const direction = active ? sort!.direction : null;
    return {
      "aria-sort": active
        ? direction === "asc"
          ? ("ascending" as const)
          : ("descending" as const)
        : ("none" as const),
      onClick: () =>
        setSort((prev) =>
          prev?.key === key
            ? { key, direction: prev.direction === "asc" ? "desc" : "asc" }
            : { key, direction: "asc" }
        ),
    };
  };

  const exportCsv = () => {
    const exportRows = sorted; // everything matching the current filter and sort
    const csv = toCsv(
      columns.filter((c) => c.value !== undefined).map((c) => c.header),
      exportRows.map((row) =>
        columns
          .filter((c) => c.value !== undefined)
          .map((c) => c.value?.(row) ?? "")
      )
    );
    downloadCsv(csvFileName, csv);
  };

  const selectedIds = useMemo(() => Array.from(selected), [selected]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-4 py-2 text-sm text-slate-400 focus-within:border-purple-500">
          <Search size={16} />
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(0);
            }}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="w-64 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
        </label>
        {exportable ? (
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-800 px-4 py-2 text-sm text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <Download size={16} />
            Export CSV
          </button>
        ) : null}
        <span className="text-xs text-slate-500" aria-live="polite">
          {sorted.length} row{sorted.length === 1 ? "" : "s"}
        </span>
      </div>

      {selected.size > 0 && selectable ? (
        <div
          role="toolbar"
          aria-label="Bulk actions"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-purple-500/40 bg-purple-500/10 px-4 py-2 text-sm text-purple-200"
        >
          <span>{selected.size} selected</span>
          {bulkActions?.(selectedIds, clearSelection)}
          <button
            type="button"
            onClick={clearSelection}
            className="ml-auto text-xs text-slate-400 underline-offset-2 hover:text-white hover:underline"
          >
            Clear selection
          </button>
        </div>
      ) : null}

      {sorted.length === 0 ? (
        (emptyState ?? (
          <p className="rounded-xl border border-slate-800 bg-slate-900 px-4 py-8 text-center text-sm text-slate-400">
            Nothing matches.
          </p>
        ))
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                {selectable ? (
                  <th className="w-10 px-3 py-3">
                    <input
                      type="checkbox"
                      aria-label="Select all rows on this page"
                      checked={allVisibleSelected}
                      // mixed is the indeterminate third state; React needs a ref
                      // effect for it, so express it via aria instead.
                      ref={(node) => {
                        if (node) node.indeterminate = someVisibleSelected;
                      }}
                      onChange={toggleAll}
                      className="accent-purple-500"
                    />
                  </th>
                ) : null}
                {columns.map((column) => {
                  const active = sort?.key === column.key;
                  const sortable = column.value !== undefined;
                  return (
                    <th
                      key={column.key}
                      className={`px-4 py-3 font-medium ${column.className ?? ""}`}
                      {...(sortable ? sortButtonProps(column.key) : {})}
                    >
                      {sortable ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 uppercase tracking-wide text-slate-500 hover:text-slate-300"
                        >
                          {column.header}
                          {active ? (
                            sort?.direction === "asc" ? (
                              <ChevronUp size={14} aria-hidden="true" />
                            ) : (
                              <ChevronDown size={14} aria-hidden="true" />
                            )
                          ) : null}
                        </button>
                      ) : (
                        column.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {visible.map((row) => {
                const id = getId(row);
                return (
                  <tr
                    key={id}
                    data-row-id={id}
                    className={
                      selected.has(id) ? "bg-purple-500/10" : undefined
                    }
                  >
                    {selectable ? (
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select row ${id}`}
                          checked={selected.has(id)}
                          onChange={() => toggleRow(id)}
                          className="accent-purple-500"
                        />
                      </td>
                    ) : null}
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={`px-4 py-3 text-slate-300 ${column.className ?? ""}`}
                      >
                        {column.render
                          ? column.render(row)
                          : (column.value?.(row) ?? "")}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 ? (
        <nav
          aria-label="Table pages"
          className="flex items-center justify-between text-sm text-slate-400"
        >
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={safePage === 0}
            className="rounded-lg border border-slate-800 px-3 py-1.5 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            Previous
          </button>
          <span aria-live="polite">
            Page {safePage + 1} of {pageCount}
          </span>
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            disabled={safePage >= pageCount - 1}
            className="rounded-lg border border-slate-800 px-3 py-1.5 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
          </button>
        </nav>
      ) : null}
    </div>
  );
}
