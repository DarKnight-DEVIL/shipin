// @vitest-environment happy-dom

/**
 * Optimistic UI on the refund request from the support center.
 *
 * The refund-offer panel used to stay visible until the POST round-trip and
 * the Firestore snapshot both landed. It now hides the moment the customer
 * submits - in both the conversation view and the sidebar list - and comes
 * back if the API rejects.
 *
 * The hook is mocked because the real one opens Firestore subscriptions; what
 * these tests pin is the optimistic contract of this component, not the hook.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import CustomerSupportCenter from "./CustomerSupportCenter";
import type { Request } from "@/types/request";

const sendMessage = vi.fn();
let mockRequests: Request[] = [];

vi.mock("@/hooks/useCustomerSupport", () => ({
  default: () => ({
    loading: false,
    tickets: [],
    requests: mockRequests,
    selectedTicket: null,
    selectedRequest: mockRequests[0] ?? null,
    setSelectedTicket: vi.fn(),
    setSelectedRequest: vi.fn(),
    selectRefundRequest: vi.fn(),
    createTicket: vi.fn(),
    openCreatedTicket: vi.fn(),
    messages: [],
    refundOffer: mockRequests[0]?.refundOffer ?? null,
    sendMessage,
  }),
}));

vi.mock("@/lib/customerApiClient", () => ({
  customerApi: vi.fn(),
  CustomerApiError: class extends Error {},
}));

import { customerApi } from "@/lib/customerApiClient";

const mockedApi = vi.mocked(customerApi);

function requestWith(overrides: Record<string, unknown>): Request {
  return {
    id: "req_1",
    status: "refund_offered",
    refundOffer: { offered: true, amount: 5000 },
    ...overrides,
  } as unknown as Request;
}

function renderCenter() {
  render(<CustomerSupportCenter customerId="cust_1" />);
}

describe("CustomerSupportCenter optimistic refund request", () => {
  beforeEach(() => {
    mockedApi.mockReset();
    vi.clearAllMocks();
  });

  it("hides the refund-offer panel immediately, before the API resolves", () => {
    mockRequests = [requestWith({})];
    // The API hangs until we resolve it - the panel must hide before that.
    mockedApi.mockReturnValue(new Promise(() => {}));

    renderCenter();

    // "Refund offered" appears in both the sidebar list and the panel.
    expect(screen.getAllByText(/refund offered/i).length).toBeGreaterThan(0);

    // The radio picks the preference; the "Request refund" button submits.
    fireEvent.click(screen.getByRole("button", { name: /request refund/i }));

    expect(mockedApi).toHaveBeenCalledWith(
      "/api/requests/req_1/refund",
      expect.objectContaining({
        method: "POST",
        body: expect.objectContaining({ preference: "wallet" }),
      })
    );
    // Both the sidebar entry and the panel hide on the optimistic flip.
    expect(screen.queryByText(/refund offered/i)).toBeNull();
  });

  it("brings the panel back when the API rejects", async () => {
    mockRequests = [requestWith({})];
    mockedApi.mockRejectedValueOnce(new Error("network down"));

    renderCenter();

    fireEvent.click(screen.getByRole("button", { name: /request refund/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/refund offered/i).length).toBeGreaterThan(0);
    });
  });
});
