// @vitest-environment happy-dom
/**
 * Tests for the SupportPanel's operator attribution display.
 *
 * The request document no longer stores the operator's email (a customer can
 * read their own request document, so storing it there disclosed the
 * operator's address). The panel resolves the email behind each `createdBy`
 * uid through the staff-only attribution endpoint. These tests pin:
 *
 *   - a refund record with only a uid shows the email resolved by the
 *     endpoint — the "By:" line works exactly as it did when the email was
 *     stored on the document;
 *   - a record that still carries a stored email (written before migration
 *     008 runs) keeps showing it, even if the endpoint fails;
 *   - when nothing can be resolved, the entry renders without a "By:" line
 *     and the panel does not crash.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  adminApi: vi.fn(),
  useSupport: vi.fn(),
}));

vi.mock("@/lib/adminApiClient", () => ({
  adminApi: mocks.adminApi,
}));

vi.mock("@/hooks/useSupport", () => ({
  default: mocks.useSupport,
}));

import SupportPanel from "./SupportPanel";

import type { Request } from "@/types/request";

const requestBase = {
  id: "req-1",
  status: "purchased",
  payment: { status: "completed" },
  totalRefundedAmount: 0,
} as unknown as Request;

const supportStub = {
  loading: false,
  tickets: [],
  selectedTicket: null,
  setSelectedTicket: vi.fn(),
  messages: [],
  sendMessage: vi.fn(),
  resolveTicket: vi.fn(),
};

beforeEach(() => {
  mocks.useSupport.mockReset().mockReturnValue(supportStub);
  mocks.adminApi.mockReset();
});

describe("SupportPanel operator attribution", () => {
  it("shows the operator email resolved from the attribution endpoint", async () => {
    mocks.adminApi.mockResolvedValue({
      success: true,
      emails: { "admin-1": "operator@shipin.test" },
    });

    render(
      <SupportPanel
        request={
          {
            ...requestBase,
            partialRefunds: [{ id: "refund-1", createdBy: "admin-1" }],
          } as unknown as Request
        }
      />
    );

    await waitFor(() =>
      expect(screen.getByText("By: operator@shipin.test")).toBeTruthy()
    );

    expect(mocks.adminApi).toHaveBeenCalledWith(
      "/api/admin/requests/req-1/staff-attribution"
    );
  });

  it("keeps showing a stored email on records written before migration 008", async () => {
    // The endpoint fails, but the old record carries the email itself.
    mocks.adminApi.mockRejectedValue(new Error("endpoint down"));

    render(
      <SupportPanel
        request={
          {
            ...requestBase,
            partialRefunds: [
              {
                id: "refund-1",
                createdBy: "admin-1",
                createdByEmail: "stored@shipin.test",
              },
            ],
          } as unknown as Request
        }
      />
    );

    await waitFor(() =>
      expect(screen.getByText("By: stored@shipin.test")).toBeTruthy()
    );
  });

  it("renders the entry without a By line when nothing can be resolved", async () => {
    mocks.adminApi.mockResolvedValue({
      success: true,
      emails: { "admin-1": null },
    });

    const { container } = render(
      <SupportPanel
        request={
          {
            ...requestBase,
            partialRefunds: [{ id: "refund-1", createdBy: "admin-1" }],
          } as unknown as Request
        }
      />
    );

    await waitFor(() => expect(mocks.adminApi).toHaveBeenCalled());

    // The refund entry itself is still rendered (amount, status), but no
    // "By:" line appears.
    expect(container.textContent).toContain("Completed");
    expect(container.textContent).not.toContain("By:");
  });
});
