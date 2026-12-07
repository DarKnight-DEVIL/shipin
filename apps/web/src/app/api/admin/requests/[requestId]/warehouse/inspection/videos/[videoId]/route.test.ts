import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  get: vi.fn(),
  txGet: vi.fn(),
  txUpdate: vi.fn(),
  runTransaction: vi.fn(),
  deleteR2Objects: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));
vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({ get: mocks.get })),
    })),
    runTransaction: mocks.runTransaction,
  },
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "__SERVER_TS__" },
}));
vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: vi.fn(),
}));
vi.mock("@/lib/r2Delete", () => ({
  deleteR2Objects: mocks.deleteR2Objects,
}));

import { recordAdminAudit } from "@/lib/adminAudit";
import { DELETE } from "./route";

const VIDEO_ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const OTHER_ID = "9c1f7d20-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
const KEY = `inspection/req-1/${VIDEO_ID}.mp4`;

const videos = [
  {
    id: VIDEO_ID,
    url: KEY,
    caption: "",
    sizeBytes: 1024,
    contentType: "video/mp4",
  },
  {
    id: OTHER_ID,
    url: `inspection/req-1/${OTHER_ID}.mp4`,
    caption: "kept",
    sizeBytes: 2048,
    contentType: "video/mp4",
  },
];

const context = (requestId = "req-1", videoId = VIDEO_ID) => ({
  params: Promise.resolve({ requestId, videoId }),
});

const request = () =>
  new NextRequest(
    `http://localhost/api/admin/requests/req-1/warehouse/inspection/videos/${VIDEO_ID}`,
    { method: "DELETE" }
  );

beforeEach(() => {
  mocks.requireAdmin.mockReset().mockResolvedValue({
    uid: "admin-1",
    email: "admin@shipin.test",
  });
  mocks.getAdminAuthError
    .mockReset()
    .mockReturnValue({ error: "Unauthorized", status: 401 });
  mocks.get.mockReset().mockResolvedValue({
    exists: true,
    data: () => ({ warehouse: { inspectionVideos: videos } }),
  });
  mocks.txGet.mockReset().mockResolvedValue({
    exists: true,
    data: () => ({ warehouse: { inspectionVideos: videos } }),
  });
  mocks.txUpdate.mockReset();
  mocks.runTransaction
    .mockReset()
    .mockImplementation(async (fn: (tx: unknown) => unknown) =>
      fn({ get: mocks.txGet, update: mocks.txUpdate })
    );
  mocks.deleteR2Objects
    .mockReset()
    .mockResolvedValue({ deleted: 1, failed: 0 });
  vi.mocked(recordAdminAudit).mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DELETE /api/admin/requests/[requestId]/warehouse/inspection/videos/[videoId]", () => {
  it("returns the admin auth error unchanged", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("no mfa"));

    const response = await DELETE(request(), context());

    expect(response.status).toBe(401);
    expect(mocks.deleteR2Objects).not.toHaveBeenCalled();
  });

  it("refuses an id that cannot be a document id", async () => {
    const response = await DELETE(request(), context("req-1", "not a uuid!"));

    expect(response.status).toBe(400);
    expect(mocks.deleteR2Objects).not.toHaveBeenCalled();
  });

  it("answers 404 for a request that does not exist", async () => {
    mocks.get.mockResolvedValue({ exists: false });

    const response = await DELETE(request(), context());

    expect(response.status).toBe(404);
    expect(mocks.deleteR2Objects).not.toHaveBeenCalled();
  });

  it("answers 404, and deletes nothing, when the clip is not on the request", async () => {
    const response = await DELETE(
      request(),
      context("req-1", "11111111-1111-4111-8111-111111111111")
    );

    expect(response.status).toBe(404);
    expect(mocks.deleteR2Objects).not.toHaveBeenCalled();
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("keeps the entry when storage reports a failed delete", async () => {
    mocks.deleteR2Objects.mockResolvedValue({ deleted: 0, failed: 1 });

    const response = await DELETE(request(), context());

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({
      code: "VIDEO_DELETE_FAILED",
    });
    expect(mocks.runTransaction).not.toHaveBeenCalled();
    expect(recordAdminAudit).not.toHaveBeenCalled();
  });

  it("keeps the entry when the delete call throws", async () => {
    mocks.deleteR2Objects.mockRejectedValue(new Error("network"));

    const response = await DELETE(request(), context());

    expect(response.status).toBe(502);
    expect(mocks.runTransaction).not.toHaveBeenCalled();
  });

  it("deletes the object, then clears only that entry", async () => {
    const response = await DELETE(request(), context());

    expect(response.status).toBe(200);
    expect(mocks.deleteR2Objects).toHaveBeenCalledWith([KEY]);

    expect(mocks.txUpdate).toHaveBeenCalledWith(expect.anything(), {
      "warehouse.inspectionVideos": [videos[1]],
      updatedAt: "__SERVER_TS__",
    });

    expect(recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "request.warehouse_inspection_video_removed",
        targetId: "req-1",
        detail: { videoId: VIDEO_ID, key: KEY },
      })
    );
  });

  it("does not lose a clip appended while the removal was in flight", async () => {
    // The transaction re-reads: a second clip landed after the initial read.
    const appended = {
      id: "22222222-2222-4222-8222-222222222222",
      url: "inspection/req-1/22222222-2222-4222-8222-222222222222.mp4",
    };

    mocks.txGet.mockResolvedValue({
      exists: true,
      data: () => ({
        warehouse: { inspectionVideos: [videos[0], videos[1], appended] },
      }),
    });

    const response = await DELETE(request(), context());

    expect(response.status).toBe(200);
    expect(mocks.txUpdate).toHaveBeenCalledWith(expect.anything(), {
      "warehouse.inspectionVideos": [videos[1], appended],
      updatedAt: "__SERVER_TS__",
    });
  });
});
