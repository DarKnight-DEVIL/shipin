// @vitest-environment happy-dom

/**
 * The sidebar's keyboard-shortcuts hint.
 *
 * The `?` sheet was reachable only by pressing a key nobody announces or by
 * finding the palette entry. The hint under the search button is the visible
 * way in; this test pins that it is a real control that opens the sheet, not
 * decoration.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn() }),
}));

import Sidebar from "./Sidebar";

function renderSidebar(onShowShortcuts: () => void) {
  render(
    <Sidebar
      pathname="/dashboard"
      unreadCount={0}
      userName="Preview"
      userEmail="preview@shipin.test"
      mobileOpen={false}
      onOpenMobile={() => {}}
      onCloseMobile={() => {}}
      onLogout={() => {}}
      onOpenPalette={() => {}}
      onShowShortcuts={onShowShortcuts}
    />
  );
}

describe("Sidebar shortcut hint", () => {
  it("opens the shortcut sheet when the hint is activated", () => {
    const onShowShortcuts = vi.fn();
    renderSidebar(onShowShortcuts);

    fireEvent.click(
      screen.getByRole("button", { name: /keyboard shortcuts/i })
    );

    expect(onShowShortcuts).toHaveBeenCalledOnce();
  });

  it("shows the ? key next to the label, matching the sheet's own list", () => {
    renderSidebar(() => {});

    const hint = screen.getByRole("button", { name: /keyboard shortcuts/i });
    expect(hint).toHaveTextContent("?");
  });
});
