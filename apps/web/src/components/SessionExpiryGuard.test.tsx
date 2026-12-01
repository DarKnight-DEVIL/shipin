// @vitest-environment happy-dom

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

import { SESSION_EXPIRED_EVENT } from "@/lib/sessionExpiry";

import SessionExpiryGuard from "./SessionExpiryGuard";

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/requests/new");
  document.body.innerHTML = "";
});

describe("SessionExpiryGuard", () => {
  it("stays hidden until the API reports an expiry", () => {
    render(<SessionExpiryGuard />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("explains the expiry, keeps typed fields and links back", () => {
    document.body.innerHTML = `
      <form data-session-draft><input name="url" value="https://example.com/item" /></form>`;

    render(<SessionExpiryGuard />);

    fireEvent(window, new CustomEvent(SESSION_EXPIRED_EVENT));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Your session expired");
    expect(dialog).toHaveTextContent("We kept the 1 field you had typed");
    expect(
      screen.getByRole("link", { name: "Sign in again" })
    ).toHaveAttribute("href", "/login?next=%2Frequests%2Fnew");
    expect(
      screen.getByRole("button", { name: "Not now" })
    ).toBeInTheDocument();
  });

  it("says nothing was lost when there were no typed fields", () => {
    render(<SessionExpiryGuard />);

    fireEvent(window, new CustomEvent(SESSION_EXPIRED_EVENT));

    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Nothing you had typed here was lost."
    );
  });
});
