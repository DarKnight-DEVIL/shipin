// @vitest-environment happy-dom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import OfflineBanner from "./OfflineBanner";

afterEach(() => {
  vi.useRealTimers();
});

describe("OfflineBanner", () => {
  it("stays out of the way while connected", () => {
    render(<OfflineBanner />);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("announces the drop and the reconnect, then clears", () => {
    vi.useFakeTimers();
    render(<OfflineBanner />);

    act(() => {
      fireEvent(window, new Event("offline"));
    });
    expect(screen.getByRole("status")).toHaveTextContent(/You're offline/);
    expect(screen.getByRole("status")).toHaveTextContent(
      /Pages already open keep their content/
    );

    act(() => {
      fireEvent(window, new Event("online"));
    });
    expect(screen.getByRole("status")).toHaveTextContent(/back online/);

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
