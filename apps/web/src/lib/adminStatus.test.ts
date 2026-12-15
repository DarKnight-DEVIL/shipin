import { describe, it, expect, vi } from "vitest";

import {
  buildStatusRows,
  fetchHealthReport,
  type HealthPayload,
} from "./adminStatus";

const healthy: HealthPayload = {
  status: "healthy",
  sentry: { release: "d267e0dd0000", booted: true, sourceMapsEnabled: true },
  redis: { status: "connected" },
  appCheck: {
    enforced: true,
    status: "enforced",
    rejectionsInvalidToken: 0,
    rejectionsMissingToken: 0,
  },
  errors: { trackedLast10Min: 0 },
  crons: { degraded: false },
  tracking: { status: "live" },
};

const row = (rows: ReturnType<typeof buildStatusRows>, label: string) => {
  const found = rows.find((r) => r.label === label);
  if (!found) throw new Error(`no row labelled ${label}`);
  return found;
};

describe("buildStatusRows", () => {
  it("reports an all-clear deployment as ok", () => {
    const rows = buildStatusRows(healthy);

    expect(row(rows, "Release").value).toBe("d267e0dd");
    expect(row(rows, "Release").state).toBe("ok");
    expect(row(rows, "Redis").state).toBe("ok");
    expect(row(rows, "App Check").state).toBe("ok");
    expect(row(rows, "Tracked errors (10 min)").state).toBe("ok");
    expect(row(rows, "Cron heartbeats").state).toBe("ok");
    expect(row(rows, "Health verdict").value).toBe("healthy");
  });

  it("treats the unconfigured tracking feed as pending, not as a fault", () => {
    // This is the whole reason the page exists: health says `degraded` because
    // India Post is unconfigured, and an operator must be able to tell that
    // apart from an actual outage.
    const rows = buildStatusRows({
      ...healthy,
      status: "degraded",
      tracking: { status: "placeholder" },
    });

    expect(row(rows, "Tracking feed").state).toBe("pending");
    expect(row(rows, "Tracking feed").value).toBe("placeholder data");
    expect(row(rows, "Tracking feed").detail).toContain("India Post");
    // The verdict itself stays informational rather than warning.
    expect(row(rows, "Health verdict").state).toBe("info");
  });

  it("warns when source maps did not upload even though Sentry is up", () => {
    const rows = buildStatusRows({
      ...healthy,
      sentry: { release: "abc12345", booted: true, sourceMapsEnabled: false },
    });

    expect(row(rows, "Sentry").state).toBe("warn");
    expect(row(rows, "Sentry").value).toContain("NOT uploaded");
  });

  it("warns when Sentry never initialised", () => {
    const rows = buildStatusRows({ ...healthy, sentry: { booted: false } });

    expect(row(rows, "Sentry").state).toBe("warn");
    expect(row(rows, "Sentry").value).toBe("not initialised");
    expect(row(rows, "Release").state).toBe("warn");
  });

  it("warns on App Check rejections and counts both kinds", () => {
    const rows = buildStatusRows({
      ...healthy,
      appCheck: {
        ...healthy.appCheck,
        rejectionsInvalidToken: 3,
        rejectionsMissingToken: 2,
      },
    });

    expect(row(rows, "App Check").value).toBe("enforced, 5 rejection(s)");
    expect(row(rows, "App Check").state).toBe("warn");
    expect(row(rows, "App Check").detail).toContain("reCAPTCHA threshold");
  });

  it("warns when App Check enforcement is off", () => {
    const rows = buildStatusRows({
      ...healthy,
      appCheck: { enforced: false, status: "configured" },
    });

    expect(row(rows, "App Check").state).toBe("warn");
    expect(row(rows, "App Check").detail).toContain("inert");
  });

  it("warns on tracked errors, stale crons and a Redis outage", () => {
    const rows = buildStatusRows({
      ...healthy,
      redis: { status: "disconnected" },
      errors: { trackedLast10Min: 4 },
      crons: { degraded: true },
    });

    expect(row(rows, "Tracked errors (10 min)").state).toBe("warn");
    expect(row(rows, "Tracked errors (10 min)").value).toBe("4");
    expect(row(rows, "Cron heartbeats").state).toBe("warn");
    expect(row(rows, "Cron heartbeats").value).toBe("stale");
    expect(row(rows, "Redis").state).toBe("warn");
  });

  it("degrades to warn rows instead of throwing on an empty payload", () => {
    // A Worker one release behind, or a partial payload, must not blank the
    // operator's dashboard.
    const rows = buildStatusRows({});

    expect(rows.length).toBeGreaterThan(5);
    expect(row(rows, "Release").value).toBe("unknown");
    expect(row(rows, "Release").state).toBe("warn");
    expect(row(rows, "Health verdict").value).toBe("unknown");
  });
});

describe("fetchHealthReport", () => {
  it("returns the parsed payload on a 200", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => healthy,
    });

    const result = await fetchHealthReport("https://example.test", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: true, health: healthy });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://example.test/api/health",
      expect.objectContaining({ cache: "no-store" })
    );
  });

  it("reports the status when the endpoint is not ready", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 503 });

    const result = await fetchHealthReport("https://example.test", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({
      ok: false,
      error: "Health endpoint answered 503.",
    });
  });

  it("returns a readable error instead of throwing when the fetch fails", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("connection reset"));

    const result = await fetchHealthReport("https://example.test", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: false, error: "connection reset" });
  });
});
