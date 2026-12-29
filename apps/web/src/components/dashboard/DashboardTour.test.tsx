// @vitest-environment happy-dom
/**
 * The dashboard tour must start once per signed-in account, target only the
 * steps that exist on the page, and stay finished after the customer closes it.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";

const authState = vi.hoisted(() => ({
  currentUser: { uid: "user-1" } as { uid: string } | null,
}));

const driverMock = vi.hoisted(() => ({
  factory: vi.fn(),
  drive: vi.fn(),
  destroy: vi.fn(),
}));

vi.mock("@/lib/firebase", () => ({ auth: authState }));

vi.mock("driver.js", () => ({
  driver: (config: unknown) => {
    driverMock.factory(config);
    return { drive: driverMock.drive, destroy: driverMock.destroy };
  },
}));

vi.mock("driver.js/dist/driver.css", () => ({}));
vi.mock("@/styles/dashboard-tour.css", () => ({}));

import DashboardTour, { DASHBOARD_TOUR_STORAGE_KEY } from "./DashboardTour";
import { replayDashboardTour } from "./dashboard-tour-events";

const storageKey = `${DASHBOARD_TOUR_STORAGE_KEY}:user-1`;

function addTourTargets() {
  for (const target of [
    "new-request",
    "metrics",
    "recent-requests",
    "shortcuts",
  ]) {
    const node = document.createElement("div");
    node.setAttribute("data-tour", target);
    document.body.appendChild(node);
  }
}

beforeEach(() => {
  authState.currentUser = { uid: "user-1" };
  driverMock.factory.mockClear();
  driverMock.drive.mockClear();
  driverMock.destroy.mockClear();
  window.localStorage.clear();
  document.body.innerHTML = "";
});

describe("DashboardTour", () => {
  it("starts the tour on the first visit and marks it seen when it ends", async () => {
    addTourTargets();
    render(<DashboardTour />);

    await waitFor(() => expect(driverMock.drive).toHaveBeenCalledTimes(1));

    const config = driverMock.factory.mock.calls[0][0] as {
      steps: unknown[];
      popoverClass: string;
      onDestroyed: () => void;
    };
    expect(config.steps).toHaveLength(4);
    expect(config.popoverClass).toBe("shipin-tour");
    expect(window.localStorage.getItem(storageKey)).toBeNull();

    config.onDestroyed();

    expect(window.localStorage.getItem(storageKey)).toBe("1");
  });

  it("skips steps whose target is not on the page", async () => {
    const node = document.createElement("div");
    node.setAttribute("data-tour", "new-request");
    document.body.appendChild(node);

    render(<DashboardTour />);

    await waitFor(() => expect(driverMock.drive).toHaveBeenCalledTimes(1));
    const config = driverMock.factory.mock.calls[0][0] as {
      steps: unknown[];
    };
    expect(config.steps).toHaveLength(1);
  });

  it("does not start again for an account that has seen it", async () => {
    addTourTargets();
    window.localStorage.setItem(storageKey, "1");

    render(<DashboardTour />);

    // Let the mount effect and any pending import settle.
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(driverMock.factory).not.toHaveBeenCalled();
    expect(driverMock.drive).not.toHaveBeenCalled();
  });

  it("does nothing while signed out", async () => {
    addTourTargets();
    authState.currentUser = null;

    render(<DashboardTour />);

    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(driverMock.factory).not.toHaveBeenCalled();
  });

  it("reopens the tour on replay after it was marked seen", async () => {
    addTourTargets();
    window.localStorage.setItem(storageKey, "1");

    render(<DashboardTour />);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(driverMock.factory).not.toHaveBeenCalled();

    replayDashboardTour();

    await waitFor(() => expect(driverMock.drive).toHaveBeenCalledTimes(1));
    expect(driverMock.factory).toHaveBeenCalledTimes(1);
    const config = driverMock.factory.mock.calls[0][0] as { steps: unknown[] };
    expect(config.steps).toHaveLength(4);
  });

  it("restarts when replay is clicked during the tour", async () => {
    addTourTargets();

    render(<DashboardTour />);
    await waitFor(() => expect(driverMock.drive).toHaveBeenCalledTimes(1));

    replayDashboardTour();

    await waitFor(() => expect(driverMock.drive).toHaveBeenCalledTimes(2));
    expect(driverMock.destroy).toHaveBeenCalledTimes(1);
  });

  it("ignores replay while signed out", async () => {
    addTourTargets();
    authState.currentUser = null;

    render(<DashboardTour />);
    replayDashboardTour();

    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(driverMock.factory).not.toHaveBeenCalled();
  });
});
