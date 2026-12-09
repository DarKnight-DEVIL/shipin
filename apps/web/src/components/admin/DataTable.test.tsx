// @vitest-environment happy-dom

/**
 * The shared admin DataTable. These tests pin the contract the admin area
 * relies on: search filters across value columns only, sorting is a toggle
 * with a stable direction, selection is page-scoped for select-all but tracks
 * individual rows, the bulk bar receives the selected ids, pagination pages
 * through the sorted set, and CSV export writes formula-safe output.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import DataTable from "./DataTable";
import { csvField, toCsv } from "@/lib/csv";

type Row = { id: string; name: string; total: number; note: string };

const rows: Row[] = [
  { id: "a", name: "Ada", total: 30, note: "ok" },
  { id: "b", name: "Brahe", total: 10, note: "ok" },
  { id: "c", name: "Copernicus", total: 20, note: '=HYPERLINK("http://evil")' },
  { id: "d", name: "Doppler", total: 40, note: "ok" },
];

const columns = [
  { key: "name", header: "Name", value: (r: Row) => r.name },
  { key: "total", header: "Total", value: (r: Row) => r.total },
  { key: "note", header: "Note", value: (r: Row) => r.note },
];

function renderTable(
  props: Partial<Parameters<typeof DataTable<Row>>[0]> = {}
) {
  return render(
    <DataTable<Row>
      rows={rows}
      getId={(row) => row.id}
      columns={columns}
      selectable
      exportable
      csvFileName="queue.csv"
      {...props}
    />
  );
}

describe("DataTable", () => {
  let download: ReturnType<typeof vi.fn>;
  let createObjectURL: ReturnType<typeof vi.fn>;
  let revokeObjectURL: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    download = vi.fn();
    createObjectURL = vi.fn(() => "blob:mock");
    revokeObjectURL = vi.fn();
    // jsdom/happy-dom lacks URL.createObjectURL; stub the pieces downloadCsv uses.
    Object.defineProperty(URL, "createObjectURL", {
      value: createObjectURL,
      configurable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: revokeObjectURL,
      configurable: true,
    });
    Object.defineProperty(HTMLAnchorElement.prototype, "click", {
      value: download,
      configurable: true,
    });
  });

  it("renders every row and the row count", () => {
    renderTable();

    expect(screen.getByText("Ada")).toBeTruthy();
    expect(screen.getByText("Brahe")).toBeTruthy();
    expect(screen.getByText("4 rows")).toBeTruthy();
  });

  it("searches across value columns only", () => {
    renderTable({
      columns: [
        ...columns,
        // Display-only column: rendered, but not searchable and not sortable.
        { key: "hidden", header: "Hidden", render: () => "needle-in-render" },
      ],
    });

    const search = screen.getByLabelText(/search/i);
    fireEvent.change(search, { target: { value: "needle-in-render" } });
    expect(screen.getByText("Nothing matches.")).toBeTruthy();

    fireEvent.change(search, { target: { value: "copernicus" } });
    expect(screen.getByText("Copernicus")).toBeTruthy();
    expect(screen.queryByText("Brahe")).toBeNull();
  });

  it("sorts numerically and toggles direction on the same header", () => {
    renderTable();

    fireEvent.click(screen.getByRole("button", { name: /total/i }));
    // ascending: 10, 20, 30, 40
    const body = document.querySelector("tbody")!;
    expect(body.textContent).toMatch(/Brahe.*Copernicus.*Ada.*Doppler/s);

    fireEvent.click(screen.getByRole("button", { name: /total/i }));
    expect(body.textContent).toMatch(/Doppler.*Ada.*Copernicus.*Brahe/s);
  });

  it("selects rows, reports ids to the bulk bar, and clears", () => {
    const bulk = vi.fn((_ids: string[], _clear: () => void) => null);
    renderTable({ bulkActions: bulk });

    fireEvent.click(screen.getByLabelText("Select row a"));
    fireEvent.click(screen.getByLabelText("Select row c"));

    expect(screen.getByText("2 selected")).toBeTruthy();
    expect(bulk).toHaveBeenCalledWith(["a", "c"], expect.any(Function));

    fireEvent.click(screen.getByRole("button", { name: /clear selection/i }));
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it("select-all covers the current page only and shows indeterminate", () => {
    renderTable({ pageSize: 2 });

    const selectAll = screen.getByLabelText(
      /select all rows on this page/i
    ) as HTMLInputElement;
    fireEvent.click(selectAll);

    expect(screen.getByText("2 selected")).toBeTruthy();
    expect(selectAll.indeterminate).toBe(false);

    // One more row on the next page makes the checkbox indeterminate.
    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    fireEvent.click(screen.getByLabelText("Select row c"));
    const selectAllAgain = screen.getByLabelText(
      /select all rows on this page/i
    ) as HTMLInputElement;
    expect(selectAllAgain.indeterminate).toBe(true);
  });

  it("pages through the sorted set", () => {
    renderTable({ pageSize: 2 });

    expect(screen.getByText("Ada")).toBeTruthy();
    expect(screen.queryByText("Copernicus")).toBeNull();
    expect(screen.getByText(/page 1 of 2/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    expect(screen.getByText("Copernicus")).toBeTruthy();
    expect(screen.queryByText("Ada")).toBeNull();
    expect(
      screen.getByRole("button", { name: /previous/i }).hasAttribute("disabled")
    ).toBe(false);
    expect(
      screen.getByRole("button", { name: /next/i }).hasAttribute("disabled")
    ).toBe(true);
  });

  it("exports the filtered, sorted rows as formula-safe CSV", () => {
    renderTable();

    fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

    expect(download).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blobArg = (createObjectURL.mock.calls[0] as unknown as [Blob])[0];
    return blobArg.text().then((text: string) => {
      expect(text).toContain("Name,Total,Note");
      // All four rows export.
      expect(text).toContain("Ada");
      expect(text).toContain("Brahe");
      expect(text).toContain("Copernicus");
      expect(text).toContain("Doppler");
      // The hostile formula cell is guarded with a leading apostrophe.
      expect(text).toContain("'=HYPERLINK");
    });
  });
});

describe("csv primitives", () => {
  it("quotes fields containing commas, quotes and newlines", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("line1\nline2")).toBe('"line1\nline2"');
  });

  it("guards formula-prefixed values with a leading apostrophe", () => {
    expect(csvField("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvField("+1-555")).toBe("'+1-555");
    expect(csvField("@risk")).toBe("'@risk");
    expect(csvField("-5")).toBe("'-5");
    expect(csvField("safe-5")).toBe("safe-5");
  });

  it("emits a BOM, header row and CRLF line endings", () => {
    const csv = toCsv(["H1", "H2"], [["a", "b"]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("H1,H2\r\na,b\r\n");
  });
});

describe("DataTable column filters", () => {
  it("filters by exact match on a value column", () => {
    renderTable({ columnFilters: { name: { equals: "ada" } } });

    expect(screen.getByText("Ada")).toBeTruthy();
    expect(screen.queryByText("Brahe")).toBeNull();
    expect(screen.getByText("1 row")).toBeTruthy();
  });

  it("bounds numeric columns with min and max", () => {
    renderTable({
      columnFilters: { total: { min: 15, max: 35 } },
    });

    expect(screen.getByText("Ada")).toBeTruthy();
    expect(screen.getByText("Copernicus")).toBeTruthy();
    expect(screen.queryByText("Brahe")).toBeNull();
    expect(screen.queryByText("Doppler")).toBeNull();
  });

  it("combines column filters and global search with AND", () => {
    renderTable({
      columnFilters: { total: { min: 15 } },
    });

    fireEvent.change(screen.getByLabelText(/search/i), {
      target: { value: "o" },
    });

    // min 15 keeps Ada (30), Copernicus (20) and Doppler (40); Brahe (10)
    // fails the bound. The search "o" then matches every survivor because
    // their note column reads "ok" - the two filters AND, but the search hits
    // a different column than the filter.
    expect(screen.getByText("Ada")).toBeTruthy();
    expect(screen.getByText("Copernicus")).toBeTruthy();
    expect(screen.getByText("Doppler")).toBeTruthy();
    expect(screen.queryByText("Brahe")).toBeNull();
  });

  it("ignores empty filter objects", () => {
    renderTable({ columnFilters: { name: {} } });

    expect(screen.getByText("4 rows")).toBeTruthy();
  });
});
