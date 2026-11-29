import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  send: vi.fn(),
  getR2Client: vi.fn(),
  getR2BucketName: vi.fn(),
  command: vi.fn(),
}));

// The admin gate (App Check, token, verified email, role, MFA) is covered in
// lib/adminAuth's own tests; this file asserts the route runs it and honours
// its denials before touching R2.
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

import { POST } from "./route";

function uploadRequest(
  options: {
    token?: string;
    file?: File | null;
    requestId?: string | null;
  } = {}
) {
  const form = new FormData();

  if (options.file !== null) {
    form.append(
      "file",
      options.file ??
        new File([new Uint8Array([0xff, 0xd8, 0xff, 1])], "box.jpg", {
          type: "image/jpeg",
        })
    );
  }
  if (options.requestId !== null) {
    form.append("requestId", options.requestId ?? "req-1");
  }

  return new Request("http://localhost/api/r2/upload", {
    method: "POST",
    headers:
      options.token === undefined
        ? {}
        : { authorization: `Bearer ${options.token}` },
    body: form,
  });
}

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
  mocks.send.mockReset().mockResolvedValue({});
  mocks.getR2Client.mockReset().mockReturnValue({ send: mocks.send });
  mocks.getR2BucketName.mockReset().mockReturnValue("shipin-bucket");
  mocks.command.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/r2/upload", () => {
  it("requires the admin gate, so an unauthenticated caller is refused", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("AUTHENTICATION_REQUIRED"));

    const response = await POST(uploadRequest());

    expect(response.status).toBe(401);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("refuses a customer, who has no staff access to evidence", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("ADMIN_ACCESS_REQUIRED"));
    mocks.getAdminAuthError.mockReturnValue({
      status: 403,
      error: "Administrator access required.",
    });

    const response = await POST(uploadRequest({ token: "good" }));

    expect(response.status).toBe(403);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("refuses an administrator without MFA before touching R2", async () => {
    // The gate this route used to skip: a valid admin ID token with no elevated
    // session must not be able to write warehouse evidence.
    mocks.requireAdmin.mockRejectedValue(new Error("MFA_REQUIRED"));
    mocks.getAdminAuthError.mockReturnValue({
      status: 401,
      error: "Multi-factor authentication required.",
    });

    const response = await POST(uploadRequest({ token: "good" }));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: "Multi-factor authentication required.",
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("requires a file", async () => {
    const response = await POST(uploadRequest({ token: "good", file: null }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "No image file provided.",
    });
  });

  it("requires a request id", async () => {
    const response = await POST(
      uploadRequest({ token: "good", requestId: null })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Request ID is required.",
    });
  });

  it("rejects unsupported file types", async () => {
    const file = new File(["pdf"], "label.pdf", { type: "application/pdf" });

    const response = await POST(uploadRequest({ token: "good", file }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Only JPG, PNG and WebP images are allowed.",
    });
  });

  it("rejects files larger than 10 MB", async () => {
    /* FormData copies the file, so a size override has to skip it entirely. */
    const oversized = new File([new Uint8Array([1])], "big.png", {
      type: "image/png",
    });
    Object.defineProperty(oversized, "size", { value: 10 * 1024 * 1024 + 1 });
    const request = {
      headers: new Headers({ authorization: "Bearer good" }),
      formData: async () => ({
        get: (key: string) => (key === "file" ? oversized : "req-1"),
      }),
    } as unknown as Request;

    const response = await POST(request);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Image must be 10 MB or smaller.",
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it.each([
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"],
  ])("stores %s under the inspection directory", async (type, extension) => {
    const signatures: Record<string, number[]> = {
      "image/jpeg": [0xff, 0xd8, 0xff, 1],
      "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      "image/webp": [
        0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
      ],
    };
    const file = new File(
      [new Uint8Array(signatures[type])],
      `photo.${extension}`,
      {
        type,
      }
    );

    const response = await POST(
      uploadRequest({ token: "good", file, requestId: "req-1" })
    );
    const body = await response.json();

    // The route takes the id from `node:crypto`, so the contract is the shape
    // (a real UUID under the request directory it was given), not a fixed value.
    const keyPattern = new RegExp(
      `^inspection/req-1/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.${extension}$`
    );

    expect(body.key).toMatch(keyPattern);
    expect(mocks.command).toHaveBeenCalledWith({
      Bucket: "shipin-bucket",
      Key: expect.stringMatching(keyPattern),
      Body: expect.any(Buffer),
      ContentType: type,
      Metadata: { requestid: "req-1" },
    });
    expect(mocks.send).toHaveBeenCalled();
    expect(body.success).toBe(true);
  });

  it("runs the admin gate before uploading", async () => {
    const file = new File([new Uint8Array([1])], "photo.jpg", {
      type: "image/jpeg",
    });

    await POST(uploadRequest({ token: "good", file, requestId: "req-1" }));

    expect(mocks.requireAdmin).toHaveBeenCalled();
  });

  it("refuses to rewrite a request id instead of validating it", async () => {
    const file = new File([new Uint8Array([1])], "photo.jpg", {
      type: "image/jpeg",
    });

    /*
     * This used to be sanitised to `reqother`, which means the id that was authorised
     * could differ from the id the caller asked for - and two different inputs could land
     * in one folder. It is refused now: authorised and written are the same string.
     */
    const response = await POST(
      uploadRequest({ token: "good", file, requestId: "req/../other" })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_REQUEST_ID",
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("refuses a Firestore id that is legal there but not in an object key", async () => {
    const file = new File([new Uint8Array([1])], "photo.jpg", {
      type: "image/jpeg",
    });

    // A dot is allowed in a document id, and would be silently removed before. Refusing
    // says what is wrong; rewriting would put the file somewhere else.
    const response = await POST(
      uploadRequest({ token: "good", file, requestId: "req.1" })
    );

    expect(response.status).toBe(400);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("refuses an id long enough to make an unusable key", async () => {
    const file = new File([new Uint8Array([1])], "photo.jpg", {
      type: "image/jpeg",
    });

    const response = await POST(
      uploadRequest({ token: "good", file, requestId: "a".repeat(129) })
    );

    expect(response.status).toBe(400);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("does not normalise case or the separator", async () => {
    const file = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 1])],
      "photo.jpg",
      {
        type: "image/jpeg",
      }
    );

    const response = await POST(
      uploadRequest({ token: "good", file, requestId: "Req_1-2" })
    );
    const body = await response.json();

    // Firestore ids are case-sensitive, so `Req_1-2` and `req_1-2` are two requests: the
    // key must not collapse them.
    expect(body.key).toContain("inspection/Req_1-2/");
  });

  it("reports an upload failure without leaking details", async () => {
    mocks.send.mockRejectedValue(new Error("r2 down"));

    const response = await POST(uploadRequest({ token: "good" }));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: "Unable to upload image.",
    });
    expect(console.error).toHaveBeenCalledWith(
      "R2 upload error:",
      expect.any(Error)
    );
  });
});
