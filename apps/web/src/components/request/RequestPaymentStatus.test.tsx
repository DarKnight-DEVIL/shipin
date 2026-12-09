// @vitest-environment happy-dom

/**
 * Optimistic UI on money-adjacent request actions.
 *
 * Both flows (request-new-quote on an expired quote, and the refund request
 * from the support center) used to wait for the POST round-trip plus the
 * Firestore snapshot before the UI reflected anything. They now show the
 * resulting state immediately: the quote button becomes the "already
 * requested" notice, and the refund-offer panel hides.
 *
 * The optimistic state is interim - the Firestore snapshot remains the source
 * of truth and overwrites it. What these tests pin is the contract: instant
 * flip on submit, revert to the actionable state on failure, and no optimistic
 * flag sticking around after a success so the snapshot can take over.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import RequestPaymentStatus from "./RequestPaymentStatus";
import type { Request } from "@/types/request";

vi.mock("@/lib/customerApiClient", () => ({
  customerApi: vi.fn(),
  CustomerApiError: class extends Error {},
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { customerApi } from "@/lib/customerApiClient";

const mockedApi = vi.mocked(customerApi);

function requestWith(overrides: Partial<Record<string, unknown>>): Request {
  return {
    id: "req_1",
    status: "awaiting_payment",
    quote: {
      total: 10000,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    },
    ...overrides,
  } as unknown as Request;
}

function renderExpired(request: Request = requestWith({})) {
  return render(
    <RequestPaymentStatus request={request} onApproveQuote={() => {}} />
  );
}

function expiredRequest(): Request {
  return requestWith({
    quote: {
      total: 10000,
      expiresAt: new Date(Date.now() - 86_400_000).toISOString(),
    },
  });
}

describe("RequestPaymentStatus optimistic quote regeneration", () => {
  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("shows the already-requested notice immediately, before the API resolves", async () => {
    // The API hangs until we resolve it - the UI must flip before that.
    mockedApi.mockReturnValue(new Promise(() => {}));

    renderExpired(expiredRequest());

    expect(
      screen.getByRole("button", { name: /request new quote/i })
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /request new quote/i }));

    expect(
      screen.getByText(/new quote already requested/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /request new quote/i })
    ).toBeNull();
    expect(mockedApi).toHaveBeenCalledTimes(1);
  });

  it("reverts to the actionable button when the API rejects", async () => {
    mockedApi.mockRejectedValueOnce(new Error("network down"));

    renderExpired(expiredRequest());

    fireEvent.click(screen.getByRole("button", { name: /request new quote/i }));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /request new quote/i })
      ).toBeTruthy();
    });
    expect(screen.queryByText(/new quote already requested/i)).toBeNull();
  });

  it("keeps showing the notice once the API succeeds, until the snapshot lands", async () => {
    mockedApi.mockResolvedValueOnce(undefined);

    renderExpired(expiredRequest());

    fireEvent.click(screen.getByRole("button", { name: /request new quote/i }));

    await waitFor(() => {
      expect(mockedApi).toHaveBeenCalled();
    });
    await waitFor(() => {
      // After success the submitting flag resets but the optimistic notice
      // stays, so the button cannot be clicked twice.
      expect(
        screen.getByText(/new quote already requested/i)
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /request new quote/i })
      ).toBeNull();
    });
  });

  it("does not flip for a live (unexpired) quote", () => {
    renderExpired();

    expect(screen.queryByText(/new quote already requested/i)).toBeNull();
    expect(mockedApi).not.toHaveBeenCalled();
  });
});
