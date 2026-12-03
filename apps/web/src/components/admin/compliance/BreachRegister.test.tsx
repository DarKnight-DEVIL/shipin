// @vitest-environment happy-dom

/**
 * Breach register admin screen.
 *
 * The screen is the only place an admin can record the Rule 7 filings, so the
 * tests assert the clocks are visible and that a save sends the timestamp the
 * admin typed — not a "now" stamped by the browser.
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  adminApi: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/adminApiClient", () => ({
  AdminApiError: class AdminApiError extends Error {
    code: string;
    status: number;

    constructor(message: string, code = "API_ERROR", status = 0) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
  adminApi: mocks.adminApi,
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));

import { AdminApiError } from "@/lib/adminApiClient";

import BreachRegister, { type BreachRegisterEntry } from "./BreachRegister";

function entry(
  overrides: Partial<BreachRegisterEntry> = {}
): BreachRegisterEntry {
  return {
    id: "breach-1",
    severity: "critical",
    description: "A public bucket exposed inspection photos.",
    status: "open",
    cyberIncident: true,
    estimatedAffectedUsers: 42,
    affectedCategories: ["shipping"],
    discoveredAt: "2026-03-01T06:00:00.000Z",
    boardReportDueAt: "2026-03-04T06:00:00.000Z",
    certInReportDueAt: "2026-03-01T12:00:00.000Z",
    filing: null,
    filingStatus: {
      hoursUntilBoardReport: -12,
      boardReportOverdue: true,
      certInOverdue: true,
      principalsNotified: false,
      boardDetailedReportFiled: false,
      complete: false,
    },
    ...overrides,
  };
}

beforeEach(() => {
  mocks.adminApi.mockReset();
  mocks.adminApi.mockResolvedValue({ success: true, breaches: [entry()] });
  mocks.toast.success.mockReset();
  mocks.toast.error.mockReset();
  window.localStorage.clear();
});

afterEach(() => {
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  });
});

describe("BreachRegister", () => {
  it("lists the breach with its outstanding clocks", async () => {
    render(<BreachRegister />);

    expect(
      await screen.findByText("A public bucket exposed inspection photos.")
    ).toBeInTheDocument();
    expect(screen.getByText("Board report overdue")).toBeInTheDocument();
    expect(screen.getByText("CERT-In overdue")).toBeInTheDocument();
    expect(screen.getByText("People not notified")).toBeInTheDocument();
  });

  it("records the Board detailed report at the timestamp entered", async () => {
    render(<BreachRegister />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Record filings" })
    );

    fireEvent.change(screen.getByLabelText(/Board detailed report/), {
      target: { value: "2026-03-03T12:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save filings" }));

    await waitFor(() =>
      expect(mocks.adminApi).toHaveBeenCalledWith("/api/compliance/breach", {
        method: "PATCH",
        body: {
          breachId: "breach-1",
          filing: {
            boardDetailedReportAt: new Date("2026-03-03T12:00").toISOString(),
          },
        },
      })
    );
    expect(mocks.toast.success).toHaveBeenCalledWith("Filing recorded.");
    expect(await screen.findByRole("status")).toHaveTextContent(
      /Filing recorded for/
    );
  });

  it("disables the CERT-In field when the breach is not a cyber incident", async () => {
    mocks.adminApi.mockResolvedValue({
      success: true,
      breaches: [
        entry({
          cyberIncident: false,
          filingStatus: {
            hoursUntilBoardReport: -12,
            boardReportOverdue: false,
            certInOverdue: false,
            principalsNotified: false,
            boardDetailedReportFiled: false,
            complete: false,
          },
        }),
      ],
    });

    render(<BreachRegister />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Record filings" })
    );

    expect(screen.getByLabelText(/CERT-In reported/)).toBeDisabled();
    expect(screen.getByText("No CERT-In duty")).toBeInTheDocument();
  });

  it("writes an un-ticked Board extension as false", async () => {
    mocks.adminApi.mockResolvedValue({
      success: true,
      breaches: [
        entry({
          filing: {
            principalsNotifiedAt: null,
            boardIntimatedAt: null,
            boardDetailedReportAt: null,
            boardExtensionGranted: true,
            certInReportedAt: null,
            notes: null,
          },
        }),
      ],
    });

    render(<BreachRegister />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Record filings" })
    );
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Save filings" }));

    await waitFor(() =>
      expect(mocks.adminApi).toHaveBeenCalledWith("/api/compliance/breach", {
        method: "PATCH",
        body: {
          breachId: "breach-1",
          filing: { boardExtensionGranted: false },
        },
      })
    );
  });

  it("flags an empty filing beside the form", async () => {
    render(<BreachRegister />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Record filings" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save filings" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Enter at least one filing time or a note/
    );
    expect(
      mocks.adminApi.mock.calls.some(
        ([, options]) => options?.method === "PATCH"
      )
    ).toBe(false);
  });

  it("flags a filing time in the future at the field", async () => {
    render(<BreachRegister />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Record filings" })
    );

    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pad = (part: number) => String(part).padStart(2, "0");
    const value = `${tomorrow.getFullYear()}-${pad(
      tomorrow.getMonth() + 1
    )}-${pad(tomorrow.getDate())}T${pad(tomorrow.getHours())}:${pad(
      tomorrow.getMinutes()
    )}`;

    fireEvent.change(screen.getByLabelText(/Board detailed report/), {
      target: { value },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save filings" }));

    expect(screen.getByText(/in the future/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Fix the highlighted time before saving."
    );
    expect(
      mocks.adminApi.mock.calls.some(
        ([, options]) => options?.method === "PATCH"
      )
    ).toBe(false);
  });

  it("keeps a draft when the form is closed before saving", async () => {
    render(<BreachRegister />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Record filings" })
    );
    fireEvent.change(screen.getByLabelText(/Board intimation/), {
      target: { value: "2026-03-02T09:30" },
    });
    fireEvent.change(screen.getByLabelText(/Notes/), {
      target: { value: "Contacted the DPO by phone" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Record filings" }));

    expect(screen.getByLabelText(/Board intimation/)).toHaveValue(
      "2026-03-02T09:30"
    );
    // Free-text notes are not persisted: they can contain personal data.
    expect(screen.getByLabelText(/Notes/)).toHaveValue("");
  });

  it("explains a rejected admin session and offers a way back", async () => {
    mocks.adminApi.mockRejectedValue(
      new AdminApiError("Admin access required", "FORBIDDEN", 403)
    );

    render(<BreachRegister />);

    expect(
      await screen.findByText("This account cannot read the breach register.")
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Anything typed into an open filing form is kept/)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute(
      "href",
      "/login?next=%2Fadmin%2Fcompliance%2Fbreaches"
    );
    expect(
      screen.getByRole("link", { name: "Go to my dashboard" })
    ).toHaveAttribute("href", "/dashboard");
  });

  it("names the offline state instead of a blank list", async () => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });
    mocks.adminApi.mockRejectedValue(new TypeError("Failed to fetch"));

    render(<BreachRegister />);

    expect(await screen.findByText("You are offline.")).toBeInTheDocument();
    expect(
      screen.getByText(/cannot be read without a connection/)
    ).toBeInTheDocument();
  });
});
