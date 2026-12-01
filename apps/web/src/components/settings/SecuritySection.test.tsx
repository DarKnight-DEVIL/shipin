// @vitest-environment happy-dom

/**
 * The settings password form is where a lockout has to be legible.
 *
 * POST /api/user/password answers 429 PASSWORD_VERIFY_LOCKED with the minutes
 * left once the per-account budget is spent. The form has to show that sentence
 * — not a generic failure, and above all not "your current password is
 * incorrect", which sends the customer to retype a password that may be right.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const customerApiMock = vi.fn();

vi.mock("@/lib/customerApiClient", () => ({
  customerApi: (...args: unknown[]) => customerApiMock(...args),
}));

// The MFA panel has its own data loading; this test is about the password form.
vi.mock("./CustomerMfaSection", () => ({
  default: () => null,
}));

import { usePasswordSettings } from "@/features/auth/hooks/usePasswordSettings";
import SecuritySection from "./SecuritySection";

const LOCKOUT = "Too many failed attempts. Try again in 15 minutes.";

/** The section as the settings page assembles it: real hook, real markup. */
function PasswordForm() {
  const settings = usePasswordSettings(true);

  return (
    <SecuritySection
      settings={settings}
      hasPasswordProvider
      hasGoogleProvider={false}
    />
  );
}

beforeEach(() => {
  customerApiMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("SecuritySection password form", () => {
  it("shows the lockout message and keeps what was typed", async () => {
    // What the client helper throws for the route's 429: the server's message.
    customerApiMock.mockRejectedValue(new Error(LOCKOUT));

    const { container } = render(<PasswordForm />);
    const form = container.querySelector("form");

    if (!form) throw new Error("password form did not render");

    const [current, next, confirm] = Array.from(
      container.querySelectorAll<HTMLInputElement>("input[type='password']")
    );

    fireEvent.change(current, { target: { value: "oldpass1" } });
    fireEvent.change(next, { target: { value: "newpass1" } });
    fireEvent.change(confirm, { target: { value: "newpass1" } });
    fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getByText(LOCKOUT)).toBeTruthy();
    });

    // Not the wrong-password answer, and the three typed values survive so the
    // customer can retry once the window passes.
    expect(screen.queryByText(/current password is incorrect/i)).toBeNull();
    expect(current.value).toBe("oldpass1");
    expect(next.value).toBe("newpass1");
    expect(confirm.value).toBe("newpass1");
  });
});
