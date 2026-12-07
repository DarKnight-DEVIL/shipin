import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  arrayUnion: vi.fn((value: unknown) => ({ __union: value })),
  send: vi.fn(),
  getR2Client: vi.fn(),
  getR2BucketName: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));
vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({ get: mocks.get, update: mocks.update })),
    })),
  },
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "__SERVER_TS__",
    arrayUnion: mocks.arrayUnion,
  },
}));
vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: vi.fn(),
}));
vi.mock("@/lib/r2", () => ({
  getR2Client: mocks.getR2Client,
  getR2BucketName: mocks.getR2BucketName,
}));
vi.mock("@aws-sdk/client-s3", () => ({
  HeadObjectCommand: class {
    kind = "head";
    constructor(public input: unknown) {}
  },
  DeleteObjectCommand: class {
    kind = "delete";
    constructor(public input: unknown) {}
  },
}));

import { recordAdminAudit } from "@/lib/adminAudit";
import { POST } from "./route";

const VIDEO_ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const KEY = `inspection/req-1/${VIDEO_ID}.mp4`;

const context = (requestId = "req-1") => ({
  params: Promise.resolve({ requestId }),
});

const request = (payload: unknown = { id: VIDEO_ID, key: KEY }) =>
  new NextRequest(
    "http://localhost/api/admin/requests/req-1/warehouse/inspection/videos",
    {
      method: "POST",
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }
  );

/** What `send()` resolves with for a HEAD of a well-formed 1 MB MP4. */
const headOk = {
  ContentType: "video/mp4",
  ContentLength: 1024 * 1024,
};

beforeEach(() => {
  mocks.requireAdmin.mockReset().mockResolvedValue({
    uid: "admin-1",
    email: "admin@shipin.test",
  });
  mocks.getAdminAuthError
    .mockReset()
    .mockReturnValue({ error: "Unauthorized", status: 401 });
  mocks.get
    .mockReset()
    .mockResolvedValue({ exists: true, data: () => ({ userId: "user-1" }) });
  mocks.update.mockReset().mockResolvedValue(undefined);
  mocks.send.mockReset().mockResolvedValue(headOk);
  mocks.getR2Client.mockReset().mockReturnValue({ send: mocks.send });
  mocks.getR2BucketName.mockReset().mockReturnValue("shipin-bucket");
  mocks.arrayUnion.mockClear();
  vi.mocked(recordAdminAudit).mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/admin/requests/[requestId]/warehouse/inspection/videos", () => {
  it("returns the admin auth error unchanged", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("no session"));

    const response = await POST(request(), context());

    expect(response.status).toBe(401);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("refuses a key recorded under a different request", async () => {
    const response = await POST(
      request({ id: VIDEO_ID, key: `inspection/req-2/${VIDEO_ID}.mp4` }),
      context()
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "VIDEO_KEY_MISMATCH",
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("refuses a key outside the inspection prefix", async () => {
    const response = await POST(
      request({ id: VIDEO_ID, key: `labels/${VIDEO_ID}.mp4` }),
      context()
    );

    expect(response.status).toBe(400);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("answers 404 for a request that does not exist", async () => {
    mocks.get.mockResolvedValue({ exists: false });

    const response = await POST(request(), context());

    expect(response.status).toBe(404);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses a key whose object was never uploaded", async () => {
    mocks.send.mockRejectedValue(new Error("NotFound"));

    const response = await POST(request(), context());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "VIDEO_NOT_UPLOADED",
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses an object stored with a non-video content type, and deletes it", async () => {
    mocks.send.mockResolvedValueOnce({
      ContentType: "text/html",
      ContentLength: 100,
    });

    const response = await POST(request(), context());

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "VIDEO_TYPE_NOT_ALLOWED",
    });
    expect(mocks.update).not.toHaveBeenCalled();
    // Second send is the delete of the rejected, unreferenced object.
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.send.mock.calls[1][0]).toMatchObject({
      kind: "delete",
      input: { Bucket: "shipin-bucket", Key: KEY },
    });
  });

  it("rejects an object above the size cap even when the URL was signed for less", async () => {
    mocks.send.mockResolvedValueOnce({
      ContentType: "video/mp4",
      ContentLength: 100 * 1024 * 1024 + 1,
    });

    const response = await POST(request(), context());

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      code: "VIDEO_TOO_LARGE",
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("records what storage holds, not what the caller claimed", async () => {
    const response = await POST(request(), context());

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      videoId: VIDEO_ID,
    });

    expect(mocks.arrayUnion).toHaveBeenCalledWith({
      id: VIDEO_ID,
      url: KEY,
      caption: "",
      sizeBytes: 1024 * 1024,
      contentType: "video/mp4",
      uploadedAt: "__SERVER_TS__",
    });

    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        "warehouse.inspectionVideos": { __union: expect.anything() },
      })
    );

    expect(recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "request.warehouse_inspection_videos",
        targetId: "req-1",
        detail: { videoId: VIDEO_ID, sizeBytes: 1024 * 1024 },
      })
    );
  });

  it("answers a repeat submit idempotently without HEADing again", async () => {
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({
        warehouse: {
          inspectionVideos: [{ id: VIDEO_ID, url: KEY }],
        },
      }),
    });

    const response = await POST(request(), context());

    expect(response.status).toBe(200);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
