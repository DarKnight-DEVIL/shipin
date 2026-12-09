// @vitest-environment happy-dom

/**
 * The command palette: Cmd/Ctrl+K opens it from any authenticated page, the
 * sidebar search button opens it too, typing filters the commands, arrows
 * move the selection, Enter runs it, and Escape or the backdrop closes with
 * focus restored to where it was. The shell owns the open state; these tests
 * drive it as a controlled component.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import CommandPalette from "./CommandPalette";

const push = vi.fn();
const onLogout = vi.fn();
const onClose = vi.fn();
const onShowShortcuts = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

function renderPalette(open = true) {
  return render(
    <CommandPalette
      open={open}
      onClose={onClose}
      onLogout={onLogout}
      onShowShortcuts={onShowShortcuts}
    />
  );
}

describe("CommandPalette", () => {
  beforeEach(() => {
    push.mockReset();
    onLogout.mockReset();
    onClose.mockReset();
  });

  it("renders nothing when closed", () => {
    renderPalette(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists every workspace command when opened empty", () => {
    renderPalette();

    for (const label of [
      "Dashboard",
      "Requests",
      "New request",
      "Wallet",
      "Addresses",
      "Track a shipment",
      "Notifications",
      "Support",
      "Settings",
      "Sign out",
    ]) {
      expect(
        screen.getByRole("option", { name: new RegExp(label, "i") })
      ).toBeTruthy();
    }
  });

  it("filters as the customer types", () => {
    renderPalette();

    const input = screen.getByLabelText(/type a command/i);
    fireEvent.change(input, { target: { value: "request" } });

    const options = screen.getAllByRole("option");
    expect(options.some((node) => node.textContent?.match(/requests/i))).toBe(
      true
    );
    expect(
      options.some((node) => node.textContent?.match(/new request/i))
    ).toBe(true);
    expect(options.some((node) => node.textContent?.match(/wallet/i))).toBe(
      false
    );
  });

  it("navigates with Enter on the active command", () => {
    renderPalette();

    const input = screen.getByLabelText(/type a command/i);
    fireEvent.change(input, { target: { value: "wallet" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(push).toHaveBeenCalledWith("/wallet");
    expect(onClose).toHaveBeenCalled();
  });

  it("moves the selection with the arrow keys before running", () => {
    renderPalette();

    const input = screen.getByLabelText(/type a command/i);
    // Down once lands on the second command: Requests.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(push).toHaveBeenCalledWith("/requests");
  });

  it("wraps the selection at both ends", () => {
    renderPalette();

    const input = screen.getByLabelText(/type a command/i);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });

    // Up from the first command wraps to the last: Sign out.
    expect(onLogout).toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("closes on Escape without running anything", () => {
    renderPalette();

    const input = screen.getByLabelText(/type a command/i);
    fireEvent.keyDown(input, { key: "Escape" });

    expect(onClose).toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(onLogout).not.toHaveBeenCalled();
  });

  it("closes on a backdrop click and keeps it open on panel clicks", () => {
    const { container } = renderPalette();

    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(container.firstChild as Element);
    expect(onClose).toHaveBeenCalled();
  });

  it("runs sign-out through the shell's handler", () => {
    renderPalette();

    fireEvent.click(screen.getByRole("option", { name: /sign out/i }));

    expect(onLogout).toHaveBeenCalled();
  });
});
