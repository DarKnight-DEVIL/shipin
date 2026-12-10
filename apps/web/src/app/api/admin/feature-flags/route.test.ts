import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * The flag admin surface: list shows states with sources, toggle changes one
 * flag and audits it, and both refuse non-admins. The lib is mocked here - a
 * featureFlags.test.ts covers resolution; these tests cover the HTTP
 * contract and the audit write.
 */

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  getFeatureFlagStates: vi.fn(),
  setRuntimeFlag: vi.fn(),
  recordAdminAudit: vi.fn(),
  validate: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));

vi.mock("@/lib/featureFlags", () => ({
  getFeatureFlagStates: mocks.getFeatureFlagStates,
  setRuntimeFlag: mocks.setRuntimeFlag,
  FEATURE_FLAGS: ["adminBroadcast", "whatsappNotifications"],
  FLAG_CACHE_TTL_MS: 30_000,
}));

vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: mocks.recordAdminAudit,
}));

vi.mock("@/lib/validation", () => ({
  readAndValidateBody: (req: NextRequest, schema: unknown) =>
    mocks.validate(req, schema),
}));

const VALIDATION_FAILURE = {
  success: false as const,
  reason: "schema" as const,
  error: "Invalid body.",
};

import { GET } from "./route";
import { POST } from "./toggle/route";
import { NextRequest } from "next/server";

const ADMIN = { uid: "admin-1", email: "admin@shipin.test" };

function adminRequest(body?: unknown): NextRequest {
  return new NextRequest("https://x.test/api/admin/feature-flags", {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}

beforeEach(() => {
  mocks.requireAdmin.mockReset();
  mocks.getAdminAuthError.mockReset();
  mocks.getFeatureFlagStates.mockReset();
  mocks.setRuntimeFlag.mockReset();
  mocks.recordAdminAudit.mockReset();
  mocks.validate.mockReset();
  mocks.requireAdmin.mockResolvedValue(ADMIN);
  mocks.recordAdminAudit.mockResolvedValue(undefined);
});

describe("GET /api/admin/feature-flags", () => {
  it("lists every flag with its state and source", async () => {
    mocks.getFeatureFlagStates.mockResolvedValue([
      { flag: "adminBroadcast", enabled: true, source: "default" },
      {
        flag: "whatsappNotifications",
        enabled: false,
        source: "runtime-switch",
      },
    ]);

    const response = await GET(adminRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = await response.json();
    expect(body.flags).toHaveLength(2);
    expect(body.flags[1]).toEqual({
      flag: "whatsappNotifications",
      enabled: false,
      source: "runtime-switch",
    });
  });

  it("refuses a non-admin caller without reading the flags", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("nope"));
    mocks.getAdminAuthError.mockReturnValue({
      error: "forbidden",
      status: 403,
    });

    const response = await GET(adminRequest());

    expect(response.status).toBe(403);
    expect(mocks.getFeatureFlagStates).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/feature-flags", () => {
  it("toggles a flag off and records the audit entry", async () => {
    mocks.validate.mockResolvedValue({
      success: true,
      data: { flag: "whatsappNotifications", enabled: false },
    });
    mocks.setRuntimeFlag.mockResolvedValue({
      flag: "whatsappNotifications",
      enabled: false,
      source: "runtime-switch",
    });

    const response = await POST(
      adminRequest({ flag: "whatsappNotifications", enabled: false })
    );

    expect(response.status).toBe(200);
    expect(mocks.setRuntimeFlag).toHaveBeenCalledWith(
      "whatsappNotifications",
      false
    );
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUid: "admin-1",
        action: "featureFlag.toggled",
        targetId: "whatsappNotifications",
        detail: { enabled: false, source: "runtime-switch" },
      })
    );
    const body = await response.json();
    expect(body.effectiveWithinMs).toBe(30_000);
  });

  it("rejects an unregistered flag before touching Redis", async () => {
    mocks.validate.mockResolvedValue(VALIDATION_FAILURE);

    const response = await POST(
      adminRequest({ flag: "notAFlag", enabled: false })
    );

    expect(response.status).toBe(400);
    expect(mocks.setRuntimeFlag).not.toHaveBeenCalled();
  });

  it("refuses a non-admin caller without toggling anything", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("nope"));
    mocks.getAdminAuthError.mockReturnValue({
      error: "forbidden",
      status: 403,
    });

    const response = await POST(
      adminRequest({ flag: "adminBroadcast", enabled: false })
    );

    expect(response.status).toBe(403);
    expect(mocks.setRuntimeFlag).not.toHaveBeenCalled();
  });
});
