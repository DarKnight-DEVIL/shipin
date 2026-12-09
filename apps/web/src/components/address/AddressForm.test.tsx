// @vitest-environment happy-dom

/**
 * Inline validation on the address form.
 *
 * The form used to rely on the browser's `required` bubble, which names one
 * field at a time and disappears on the next click. These tests pin the
 * replacement: a message per empty field, tied to its input with
 * `aria-invalid` and `aria-describedby`, cleared when the field is edited.
 *
 * The country and phone widgets are mocked: they carry a large dataset and a
 * third-party input, and neither is part of this contract.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import AddressForm from "./AddressForm";

vi.mock("./CountrySelect", () => ({
  default: () => <select aria-label="Country" />,
}));

vi.mock("./PhoneInput", () => ({
  default: () => <input aria-label="Phone" />,
}));

const onSubmit = vi.fn();

function submitEmpty() {
  render(<AddressForm onSubmit={onSubmit} />);
  const form = screen
    .getByRole("button", { name: /save address/i })
    .closest("form") as HTMLFormElement;
  fireEvent.submit(form);
}

const REQUIRED_FIELDS = [
  ["Label", "Enter a label, for example Home."],
  ["Recipient", "Enter the recipient's full name."],
  ["State / region", "Enter the state or region."],
  ["City", "Enter the city."],
  ["Postal code", "Enter the postal code."],
  ["Street address", "Enter the street address."],
] as const;

describe("AddressForm inline errors", () => {
  it("shows a message and aria-invalid for each empty required field", () => {
    submitEmpty();

    expect(onSubmit).not.toHaveBeenCalled();

    for (const [label, message] of REQUIRED_FIELDS) {
      const input = screen.getByLabelText(label);
      const error = screen.getByText(message);

      expect(error).toBeInTheDocument();
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input.getAttribute("aria-describedby")).toBe(error.id);
    }
  });

  it("clears a field's message as soon as that field is edited", () => {
    submitEmpty();

    const labelInput = screen.getByLabelText("Label");
    fireEvent.change(labelInput, { target: { value: "Home" } });

    expect(
      screen.queryByText("Enter a label, for example Home.")
    ).not.toBeInTheDocument();
    expect(labelInput).not.toHaveAttribute("aria-invalid");
    expect(labelInput).not.toHaveAttribute("aria-describedby");

    // The other messages are untouched.
    expect(screen.getByText("Enter the city.")).toBeInTheDocument();
  });
});
