// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  customerApi: vi.fn(),
  getCustomersWithWallets: vi.fn(),
  /** Class-shaped so `instanceof CustomerApiError` works in the hook. */
  CustomerApiError: class CustomerApiError extends Error {
    code?: string;
    constructor(message: string, options?: { code?: string }) {
      super(message);
      this.code = options?.code;
    }
  },
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/customerApiClient", () => ({
  customerApi: mocks.customerApi,
  // A class, so `instanceof CustomerApiError` in the hook behaves like the
  // real client: typed API errors carry the route's validation message.
  CustomerApiError: mocks.CustomerApiError,
}));
vi.mock("@/features/admin/client/customersClient", () => ({
  getCustomersWithWallets: mocks.getCustomersWithWallets,
}));

import { useAdminWallet } from "./useAdminWallet";
import type { AdminCustomer } from "@/features/admin/client/customersClient";

const customers = [
  { id: "c1", displayName: "Ada Lovelace", email: "ada@example.com" },
] as unknown as AdminCustomer[];

beforeEach(() => {
  Object.values(mocks.toast).forEach((fn) => fn.mockReset());
  mocks.customerApi.mockReset().mockResolvedValue({ success: true });
  mocks.getCustomersWithWallets.mockReset().mockResolvedValue(customers);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function mount() {
  const view = renderHook(() => useAdminWallet());
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

describe("useAdminWallet — loading", () => {
  it("loads the customer list", async () => {
    const { result } = await mount();

    expect(result.current.customers).toHaveLength(1);
    expect(result.current.errorMessage).toBe("");
  });

  it("reports a load failure", async () => {
    mocks.getCustomersWithWallets.mockRejectedValue(new Error("offline"));
    const { result } = await mount();

    expect(result.current.errorMessage).toBe("Unable to load customers.");
    expect(result.current.loading).toBe(false);
  });
});

describe("useAdminWallet — validation", () => {
  it("requires a selected customer", async () => {
    const { result } = await mount();

    await act(async () => {
      await result.current.handleAddCredits();
    });

    expect(mocks.toast.warning).toHaveBeenCalledWith(
      "Select a customer first."
    );
    expect(mocks.customerApi).not.toHaveBeenCalled();
  });

  it.each(["", "0", "-5", "abc"])("rejects the amount %j", async (amount) => {
    const { result } = await mount();

    await act(async () => {
      result.current.setSelectedCustomer(customers[0]);
      result.current.setAmount(amount);
    });
    await act(async () => {
      await result.current.handleAddCredits();
    });

    expect(mocks.toast.warning).toHaveBeenCalledWith("Enter a valid amount.");
    expect(mocks.customerApi).not.toHaveBeenCalled();
  });
});

describe("useAdminWallet — crediting", () => {
  it("posts the credit and refreshes the balances", async () => {
    const { result } = await mount();

    await act(async () => {
      result.current.setSelectedCustomer(customers[0]);
      result.current.setAmount("12.5");
      result.current.setDescription("Goodwill");
    });
    await act(async () => {
      await result.current.handleAddCredits();
    });

    expect(mocks.customerApi).toHaveBeenCalledWith("/api/admin/wallet/credit", {
      method: "POST",
      body: { customerId: "c1", amount: 12.5, description: "Goodwill" },
    });
    expect(result.current.successMessage).toBe(
      "$12.50 credited to Ada Lovelace."
    );
    expect(result.current.amount).toBe("");
    expect(result.current.description).toBe("");
    expect(mocks.getCustomersWithWallets).toHaveBeenCalledTimes(2);
  });

  it("uses the default description when none is given", async () => {
    const { result } = await mount();

    await act(async () => {
      result.current.setSelectedCustomer(customers[0]);
      result.current.setAmount("5");
    });
    await act(async () => {
      await result.current.handleAddCredits();
    });

    expect(mocks.customerApi).toHaveBeenCalledWith(
      "/api/admin/wallet/credit",
      expect.objectContaining({
        body: expect.objectContaining({ description: "Admin credit" }),
      })
    );
  });

  it("acknowledges the pending-refund gate and re-sends with force", async () => {
    // The route now refuses the credit until the admin explicitly accepts the
    // double-credit risk; the hook turns that refusal into a browser confirm
    // and re-sends with force: true. The warning still toasts on the success.
    const warningText =
      "This customer has a pending refund request. This credit is not linked to it.";
    // happy-dom ships no window.confirm, so the acknowledgement is a plain
    // assignment restored at the end of the test.
    const originalConfirm = window.confirm;
    const confirmSpy = vi.fn(() => true);
    window.confirm = confirmSpy;
    mocks.customerApi
      .mockRejectedValueOnce(
        new mocks.CustomerApiError(warningText, {
          code: "PENDING_REFUND_ACK_REQUIRED",
        })
      )
      .mockResolvedValueOnce({ success: true, warning: warningText });
    const { result } = await mount();

    await act(async () => {
      result.current.setSelectedCustomer(customers[0]);
      result.current.setAmount("12.5");
    });
    await act(async () => {
      await result.current.handleAddCredits();
    });

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(mocks.customerApi).toHaveBeenLastCalledWith(
      "/api/admin/wallet/credit",
      expect.objectContaining({
        body: expect.objectContaining({ force: true }),
      })
    );
    expect(result.current.successMessage).toBe(
      "$12.50 credited to Ada Lovelace."
    );
    expect(mocks.toast.warning).toHaveBeenCalledWith(warningText);
    window.confirm = originalConfirm;
  });

  it("issues nothing when the admin declines the pending-refund acknowledgement", async () => {
    const originalConfirm = window.confirm;
    window.confirm = () => false;
    mocks.customerApi.mockRejectedValueOnce(
      new mocks.CustomerApiError("pending refund", {
        code: "PENDING_REFUND_ACK_REQUIRED",
      })
    );
    const { result } = await mount();

    await act(async () => {
      result.current.setSelectedCustomer(customers[0]);
      result.current.setAmount("12.5");
    });
    await act(async () => {
      await result.current.handleAddCredits();
    });

    // Exactly one POST: declining must not retry, and nothing was credited.
    expect(mocks.customerApi).toHaveBeenCalledTimes(1);
    expect(result.current.successMessage).toBe("");
    expect(result.current.errorMessage).toBe("Credit not issued.");
    expect(mocks.getCustomersWithWallets).toHaveBeenCalledTimes(1);
    window.confirm = originalConfirm;
  });

  it("reports an unsuccessful response", async () => {
    mocks.customerApi.mockResolvedValue({ success: false });
    const { result } = await mount();

    await act(async () => {
      result.current.setSelectedCustomer(customers[0]);
      result.current.setAmount("5");
    });
    await act(async () => {
      await result.current.handleAddCredits();
    });

    expect(result.current.errorMessage).toBe(
      "Operation failed. Please try again."
    );
  });

  it("surfaces a typed API validation message", async () => {
    const { result } = await mount();

    await act(async () => {
      result.current.setSelectedCustomer(customers[0]);
      result.current.setAmount("12.5");
    });
    mocks.customerApi.mockRejectedValueOnce(
      new mocks.CustomerApiError(
        "The wallet credit must equal the recorded wallet portion of this refund."
      )
    );
    await act(async () => {
      await result.current.handleAddCredits();
    });

    expect(result.current.errorMessage).toBe(
      "The wallet credit must equal the recorded wallet portion of this refund."
    );
  });

  it("reports a request failure", async () => {
    mocks.customerApi.mockRejectedValue(new Error("network"));
    const { result } = await mount();

    await act(async () => {
      result.current.setSelectedCustomer(customers[0]);
      result.current.setAmount("5");
    });
    await act(async () => {
      await result.current.handleAddCredits();
    });

    expect(result.current.errorMessage).toBe(
      "Could not complete the transaction."
    );
    expect(result.current.adding).toBe(false);
  });

  it("clears messages on demand", async () => {
    mocks.customerApi.mockRejectedValue(new Error("network"));
    const { result } = await mount();

    await act(async () => {
      result.current.setSelectedCustomer(customers[0]);
      result.current.setAmount("5");
    });
    await act(async () => {
      await result.current.handleAddCredits();
    });
    await act(async () => {
      result.current.clearMessages();
    });

    expect(result.current.errorMessage).toBe("");
    expect(result.current.successMessage).toBe("");
  });
});
