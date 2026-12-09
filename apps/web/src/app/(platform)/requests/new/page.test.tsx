// @vitest-environment happy-dom

/**
 * Inline validation on the new-request form.
 *
 * The submit guard used to be one toast ("Please complete all item details.")
 * that named no field. These tests pin the replacement: a message under each
 * empty item field, tied to its input with `aria-invalid` and
 * `aria-describedby`, cleared when that field is edited.
 *
 * Auth, the address list and the toast are mocked. The address form is a
 * dynamic import behind a closed modal, so it is stubbed out.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  getAddresses: vi.fn(),
  toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

vi.mock("next/dynamic", () => ({ default: () => () => null }));

vi.mock("sonner", () => ({ toast: mocks.toast }));

vi.mock("@/lib/firebase", () => ({
  auth: {
    currentUser: { uid: "user-1" },
    onAuthStateChanged: (callback: (user: unknown) => void) => {
      callback({ uid: "user-1" });
      return () => {};
    },
  },
}));

vi.mock("@/features/addresses/client/addresses", () => ({
  getAddresses: mocks.getAddresses,
  addAddress: vi.fn(),
}));

vi.mock("@/lib/customerApiClient", () => ({
  customerApi: vi.fn(),
  CustomerApiError: class extends Error {},
}));

import NewRequestPage from "./page";

const ADDRESS_MISSING = "Select a delivery address to submit this request.";

const ADDRESS = {
  id: "addr-1",
  label: "Home",
  recipientName: "Test User",
  phone: "+911234567890",
  email: "",
  country: "IN",
  state: "MH",
  city: "Mumbai",
  postalCode: "400001",
  addressLine1: "1 Test Street",
  addressLine2: "",
  isDefault: true,
};

async function submitEmptyItem() {
  render(<NewRequestPage />);

  const submit = screen.getByRole("button", { name: "Submit request" });
  // The button stays disabled until the address list loads.
  await waitFor(() => expect(submit).not.toBeDisabled());
  fireEvent.click(submit);
}

describe("new-request form inline errors", () => {
  beforeEach(() => {
    mocks.getAddresses.mockReset().mockResolvedValue([ADDRESS]);
    mocks.toast.warning.mockReset();
  });

  it("shows a message and aria-invalid for an empty item name and URL", async () => {
    await submitEmptyItem();

    const name = screen.getByPlaceholderText("e.g. Sony WH-1000XM5");
    const url = screen.getByPlaceholderText("https://amazon.in/...");
    const nameError = screen.getByText("Enter the product name.");
    const urlError = screen.getByText("Enter the product link.");

    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name.getAttribute("aria-describedby")).toBe(nameError.id);
    expect(url).toHaveAttribute("aria-invalid", "true");
    expect(url.getAttribute("aria-describedby")).toBe(urlError.id);

    // With an address on file, the address message stays out of the way.
    expect(screen.queryByText(ADDRESS_MISSING)).toBeNull();
  });

  it("explains the disabled submit button when no delivery address exists", async () => {
    mocks.getAddresses.mockResolvedValue([]);
    render(<NewRequestPage />);

    const message = await screen.findByText(ADDRESS_MISSING);
    const submit = screen.getByRole("button", { name: "Submit request" });

    expect(submit).toBeDisabled();
    expect(submit.getAttribute("aria-describedby")).toBe(message.id);
  });

  it("clears a field's message as soon as that field is edited", async () => {
    await submitEmptyItem();

    const name = screen.getByPlaceholderText("e.g. Sony WH-1000XM5");
    fireEvent.change(name, { target: { value: "Sony WH-1000XM5" } });

    expect(
      screen.queryByText("Enter the product name.")
    ).not.toBeInTheDocument();
    expect(name).not.toHaveAttribute("aria-invalid");
    expect(name).not.toHaveAttribute("aria-describedby");

    // The URL message is untouched.
    expect(screen.getByText("Enter the product link.")).toBeInTheDocument();
  });
});
