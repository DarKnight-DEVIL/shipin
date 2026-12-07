import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  getSignedUrl: vi.fn(),
  getR2Client: vi.fn(),
  getR2BucketName: vi.fn(),
  command: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));
vi.mock("@/lib/r2", () => ({
  getR2Client: mocks.getR2Client,
  getR2BucketName: mocks.getR2BucketName,
}));
vi.mock("@aws-sdk/client-s3", () => ({
  PutObjectCommand: class {
    input: unknown;
    constructor(input: unknown) {
      mocks.command(input);
      this.input = input;
    }
  },
}));
vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: mocks.getSignedUrl,
}));

import { POST } from "./route";

const body = (overrides: Record<string, unknown> = {}) => ({
  requestId: "req-1",
  contentType: "video/mp4",
  sizeBytes: 1024,
  ...overrides,
});

const request = (payload: unknown = body()) =>
  new Request("http://localhost/api/r2/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

beforeEach(() => {
  mocks.requireAdmin.mockReset().mockResolvedValue({
    uid: "admin-1",
    email: "admin@shipin.test",
    mfaVerified: true,
  });
  mocks.getAdminAuthError.mockReset().mockReturnValue({
    status: 401,
    error: "Authentication required.",
  });
  mocks.getSignedUrl
    .mockReset()
    .mockResolvedValue("https://bucket.example/upload?sig=1");
  mocks.getR2Client.mockReset().mockReturnValue({ send: vi.fn() });
  mocks.getR2BucketName.mockReset().mockReturnValue("shipin-bucket");
  mocks.command.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/r2/upload-url", () => {
  it("refuses a caller the admin gate rejects, before signing anything", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("no mfa"));

    const response = await POST(request());

    expect(response.status).toBe(401);
    expect(mocks.getSignedUrl).not.toHaveBeenCalled();
  });

  it("rejects a content type that is not a browser-native video", async () => {
    const response = await POST(
      request(body({ contentType: "video/quicktime" }))
    );

    expect(response.status).toBe(400);
    expect(mocks.getSignedUrl).not.toHaveBeenCalled();
  });

  it("rejects a declared size above the cap", async () => {
    const response = await POST(
      request(body({ sizeBytes: 100 * 1024 * 1024 + 1 }))
    );

    expect(response.status).toBe(400);
    expect(mocks.getSignedUrl).not.toHaveBeenCalled();
  });

  it("refuses a request id that would not survive a round trip into a key", async () => {
    const response = await POST(request(body({ requestId: "../labels" })));

    expect(response.status).toBe(400);
    expect(mocks.getSignedUrl).not.toHaveBeenCalled();
  });

  it("signs a PUT for an inspection key with the declared type and a short TTL", async () => {
    const response = await POST(request());
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(payload.success).toBe(true);
    expect(payload.key).toMatch(
      /^inspection\/req-1\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/
    );
    expect(payload.uploadUrl).toBe("https://bucket.example/upload?sig=1");
    expect(payload.expiresIn).toBe(300);
    expect(payload.maxBytes).toBe(100 * 1024 * 1024);

    expect(mocks.command).toHaveBeenCalledWith({
      Bucket: "shipin-bucket",
      Key: payload.key,
      ContentType: "video/mp4",
      // Pinned to the declared size: a signature that carries it cannot be
      // reused for a larger body, which is the whole point of asking for the
      // size up front (and of capping it).
      ContentLength: 1024,
      Metadata: { requestid: "req-1" },
    });
    expect(mocks.getSignedUrl).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { expiresIn: 300, signableHeaders: expect.any(Set) }
    );
  });

  it("stores a WebM clip with a .webm key", async () => {
    const response = await POST(request(body({ contentType: "video/webm" })));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.key.endsWith(".webm")).toBe(true);
  });

  it("answers 500 when the presigner fails", async () => {
    mocks.getSignedUrl.mockRejectedValue(new Error("no credentials"));

    const response = await POST(request());
    const payload = await response.json();

    expect(response.status).toBe(500);
    expect(payload.success).toBe(false);
  });
});
