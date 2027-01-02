/**
 * The replay helper must be safe to import or call during server rendering and
 * must dispatch the event on window in the browser.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DASHBOARD_TOUR_REPLAY_EVENT,
  replayDashboardTour,
} from "./dashboard-tour-events";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("dashboard-tour-events", () => {
  it("does nothing when window is not defined", () => {
    vi.stubGlobal("window", undefined);

    expect(() => replayDashboardTour()).not.toThrow();
  });

  it("dispatches the replay event on window", () => {
    const target = new EventTarget();
    const listener = vi.fn();
    target.addEventListener(DASHBOARD_TOUR_REPLAY_EVENT, listener);
    vi.stubGlobal("window", target);

    replayDashboardTour();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toBeInstanceOf(Event);
  });
});
