// @vitest-environment happy-dom

import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import LoadingHint from "./LoadingHint";

afterEach(() => {
  vi.useRealTimers();
});

describe("LoadingHint", () => {
  it("says nothing while the wait is still normal", () => {
    vi.useFakeTimers();
    render(<LoadingHint label="Still loading this page…" />);

    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("explains a long wait instead of looking frozen", () => {
    vi.useFakeTimers();
    render(<LoadingHint label="Still loading this page…" />);

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      /Still loading this page…/
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      /check your connection/
    );
  });
});
