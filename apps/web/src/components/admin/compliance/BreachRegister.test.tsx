// @vitest-environment happy-dom

/**
 * Breach register admin screen.
 *
 * The screen is the only place an admin can record the Rule 7 filings, so the
 * tests assert the clocks are visible and that a save sends the timestamp the
 * admin typed — not a "now" stamped by the browser.
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  adminApi: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/adminApiClient", () => ({
  AdminApiError: class AdminApiError extends Error {},
  adminApi: mocks.adminApi,
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));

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

  it("refuses to save a filing form with nothing entered", async () => {
    render(<BreachRegister />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Record filings" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save filings" }));

    expect(mocks.toast.error).toHaveBeenCalledWith(
      "Enter at least one filing before saving."
    );
    expect(
      mocks.adminApi.mock.calls.some(([, options]) => options?.method === "PATCH")
    ).toBe(false);
  });
});
