import { describe, it, expect } from "vitest";

import type { HealthPayload } from "./adminStatus";
import {
  buildPublicStatus,
  isPubliclyDegraded,
  STATUS_UNAVAILABLE,
} from "./publicStatus";

const healthy: HealthPayload = {
  status: "healthy",
  redis: { status: "connected" },
  errors: { trackedLast10Min: 0 },
  crons: { degraded: false },
  tracking: { status: "live" },
};

const component = (
  status: ReturnType<typeof buildPublicStatus>,
  id: string
) => {
  const found = status.components.find((c) => c.id === id);
  if (!found) throw new Error(`no component ${id}`);
  return found;
};

describe("buildPublicStatus", () => {
  it("reports all clear when every check passes", () => {
    const status = buildPublicStatus(healthy);

    expect(status.overall).toBe("operational");
    expect(status.headline).toBe("All services are operating normally");
    expect(component(status, "website").state).toBe("operational");
    expect(component(status, "updates").state).toBe("operational");
    expect(component(status, "tracking").state).toBe("operational");
  });

  it("does not announce an outage for a feature that is simply unbuilt", () => {
    // The regression this guards: health reports `degraded` because the carrier
    // feed is unconfigured. A customer must read "not available yet", not
    // "degraded", and the overall verdict must stay operational.
    const status = buildPublicStatus({
      ...healthy,
      status: "degraded",
      tracking: { status: "placeholder" },
    });

    expect(component(status, "tracking").state).toBe("coming_soon");
    expect(component(status, "tracking").summary).toContain(
      "Not available yet"
    );
    expect(status.overall).toBe("operational");
    expect(status.headline).toBe("All services are operating normally");
  });

  it("degrades the website when errors are being tracked", () => {
    const status = buildPublicStatus({
      ...healthy,
      errors: { trackedLast10Min: 7 },
    });

    expect(component(status, "website").state).toBe("degraded");
    expect(component(status, "website").summary).toContain("retry");
    expect(status.overall).toBe("degraded");
    expect(status.headline).toBe("Some services are degraded");
  });

  it("degrades the website when the shared store is down", () => {
    const status = buildPublicStatus({
      ...healthy,
      redis: { status: "disconnected" },
    });

    expect(component(status, "website").state).toBe("degraded");
    expect(status.overall).toBe("degraded");
  });

  it("degrades request updates when the scheduled jobs go stale", () => {
    const status = buildPublicStatus({
      ...healthy,
      crons: { degraded: true },
    });

    expect(component(status, "updates").state).toBe("degraded");
    expect(component(status, "updates").summary).toContain("later than usual");
    expect(component(status, "website").state).toBe("operational");
    expect(status.overall).toBe("degraded");
  });

  it("never exposes operator detail in a customer-facing string", () => {
    const status = buildPublicStatus({
      ...healthy,
      sentry: { release: "d267e0dd", booted: false, sourceMapsEnabled: false },
      appCheck: { enforced: false, rejectionsInvalidToken: 4 },
      errors: { trackedLast10Min: 2 },
    });

    const text = JSON.stringify(status).toLowerCase();
    for (const internal of [
      "sentry",
      "source map",
      "app check",
      "rejection",
      "redis",
      "release",
      "d267e0dd",
    ]) {
      expect(text).not.toContain(internal);
    }
  });

  it("reports an outage when the health check itself cannot be read", () => {
    expect(STATUS_UNAVAILABLE.overall).toBe("outage");
    expect(STATUS_UNAVAILABLE.headline).toBe(
      "Status information is unavailable"
    );
    expect(
      STATUS_UNAVAILABLE.components.every((c) => c.state === "outage")
    ).toBe(true);
  });
});

describe("isPubliclyDegraded", () => {
  const sample = {
    errorsRecent: 0,
    cronsDegraded: false,
    redisConnected: true,
  };

  it("does not count the tracking placeholder as degraded", () => {
    // The stored status is "degraded" every hour until India Post onboarding is
    // done. Counting that here made the page say "all services are operating
    // normally" and "3 of 3 hourly checks recorded a degraded service" at once.
    expect(isPubliclyDegraded(sample)).toBe(false);
  });

  it.each([
    ["tracked errors", { ...sample, errorsRecent: 2 }],
    ["degraded crons", { ...sample, cronsDegraded: true }],
    ["a disconnected store", { ...sample, redisConnected: false }],
  ])("counts %s", (_name, input) => {
    expect(isPubliclyDegraded(input)).toBe(true);
  });
});

describe("buildPublicStatus in Hindi", () => {
  it("answers in Hindi and reaches the same verdict", () => {
    const status = buildPublicStatus(healthy, "hi");

    expect(status.overall).toBe("operational");
    expect(status.headline).toBe("सभी सेवाएँ सामान्य रूप से चल रही हैं");
    expect(component(status, "tracking").name).toBe("शिपमेंट ट्रैकिंग");
  });

  it("keeps the coming-soon wording instead of calling it an outage", () => {
    const status = buildPublicStatus(
      { ...healthy, tracking: { status: "placeholder" } },
      "hi"
    );

    expect(status.overall).toBe("operational");
    expect(component(status, "tracking").summary).toContain("अभी उपलब्ध नहीं");
  });
});
