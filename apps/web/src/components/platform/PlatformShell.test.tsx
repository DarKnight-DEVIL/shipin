// @vitest-environment happy-dom

/**
 * The `?` keyboard shortcut sheet.
 *
 * It exists because three keyboard actions had no in-product explanation. The
 * two ways to get it wrong are tested here: the key must open the list from a
 * page, and it must stay out of the way while the customer types in a field.
 *
 * The sidebar, palette, auth and font are mocked; the sheet itself is real.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/font/google", () => ({
  Bricolage_Grotesque: () => ({ variable: "font-display" }),
}));

vi.mock("firebase/auth", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/firebase", () => ({ auth: { currentUser: null } }));
vi.mock("@/lib/mfaSessionClient", () => ({ endMfaSession: vi.fn() }));
vi.mock("@/lib/pageSessionClient", () => ({ endPageSession: vi.fn() }));
vi.mock("@/hooks/useUnreadNotifications", () => ({
  useUnreadNotifications: () => 0,
}));
vi.mock("./Sidebar", () => ({ default: () => <nav aria-label="Sidebar" /> }));
vi.mock("./CommandPalette", () => ({ default: () => null }));

import PlatformShell from "./PlatformShell";

function renderShell(children: React.ReactNode = <p>Page body</p>) {
  render(
    <PlatformShell userName="Preview" userEmail="preview@shipin.test">
      {children}
    </PlatformShell>
  );
}

describe("PlatformShell shortcut sheet", () => {
  it("opens with ? and closes with Escape", () => {
    renderShell();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "?" });

    expect(
      screen.getByRole("dialog", { name: "Keyboard shortcuts" })
    ).toBeInTheDocument();
    expect(screen.getByText("Search and jump to a page")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("leaves ? alone while the customer types in a field", () => {
    renderShell(<input aria-label="Product name" />);

    fireEvent.keyDown(screen.getByLabelText("Product name"), { key: "?" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
