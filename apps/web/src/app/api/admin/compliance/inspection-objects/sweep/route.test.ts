import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyCronRequest: vi.fn(),
  listSend: vi.fn(),
  deleteR2Objects: vi.fn(),
  stateGet: vi.fn(),
  stateSet: vi.fn(),
  getAll: vi.fn(),
}));

vi.mock("@/lib/cronAuth", () => ({
  verifyCronRequest: mocks.verifyCronRequest,
}));
vi.mock("@/lib/cronHeartbeat", () => ({
  withCronHeartbeat: (_job: string, handler: unknown) => handler,
}));
vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    doc: vi.fn(() => ({ get: mocks.stateGet, set: mocks.stateSet })),
    collection: vi.fn(() => ({ doc: (id: string) => ({ id }) })),
    getAll: mocks.getAll,
  },
}));
vi.mock("@/lib/r2", () => ({
  getR2Client: () => ({ send: mocks.listSend }),
  getR2BucketName: () => "shipin-bucket",
  getR2EndpointHost: () => "account-123.r2.cloudflarestorage.com",
}));
vi.mock("@/lib/r2Delete", () => ({
  deleteR2Objects: mocks.deleteR2Objects,
}));
vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: vi.fn(),
}));
vi.mock("@aws-sdk/client-s3", () => ({
  ListObjectsV2Command: class {
    constructor(public input: unknown) {}
  },
  ListBucketsCommand: class {
    constructor(public input: unknown) {}
  },
}));

import { ListBucketsCommand } from "@aws-sdk/client-s3";
import { recordAdminAudit } from "@/lib/adminAudit";
import { SWEEP_MAX_PAGES } from "@/lib/compliance/inspectionObjects";
import { POST } from "./route";

const DAY = 24 * 60 * 60 * 1000;

const old = () => new Date(Date.now() - 3 * DAY);

function page(
  keys: string[],
  options: { truncated?: boolean; token?: string } = {}
) {
  return {
    IsTruncated: options.truncated ?? false,
    NextContinuationToken: options.token,
    Contents: keys.map((Key) => ({ Key, LastModified: old() })),
  };
}

function request(query = "") {
  return new Request(
    `http://localhost/api/admin/compliance/inspection-objects/sweep${query}`,
    { method: "POST" }
  );
}

beforeEach(() => {
  mocks.verifyCronRequest.mockReset().mockResolvedValue(true);
  mocks.listSend.mockReset();
  mocks.deleteR2Objects
    .mockReset()
    .mockResolvedValue({ deleted: 0, failed: 0 });
  mocks.stateGet.mockReset().mockResolvedValue({ data: () => ({}) });
  mocks.stateSet.mockReset().mockResolvedValue(undefined);
  mocks.getAll
    .mockReset()
    .mockImplementation(async (...refs: Array<{ id: string }>) =>
      refs.map((ref) => ({
        exists: true,
        id: ref.id,
        data: () => ({
          warehouse: {
            inspectionPhotos: [`inspection/${ref.id}/kept.jpg`],
          },
        }),
      }))
    );
  vi.mocked(recordAdminAudit).mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/admin/compliance/inspection-objects/sweep", () => {
  it("refuses a caller without the cron signature", async () => {
    mocks.verifyCronRequest.mockResolvedValue(false);

    const response = await POST(request());

    expect(response.status).toBe(401);
    expect(mocks.listSend).not.toHaveBeenCalled();
  });

  it("reports an unrecorded object without deleting it by default", async () => {
    mocks.listSend.mockResolvedValue(
      page(["inspection/req-1/orphan.mp4", "inspection/req-1/kept.jpg"])
    );

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({
      dryRun: true,
      scanned: 2,
      referenced: 1,
      orphans: 1,
      deleted: 0,
    });
    expect(body.data.orphanKeys).toEqual(["inspection/req-1/orphan.mp4"]);
    expect(mocks.deleteR2Objects).not.toHaveBeenCalled();
    expect(recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "compliance.inspection_object_sweep",
        targetId: "inspection/",
      })
    );
  });

  it("skips an object younger than the grace window", async () => {
    mocks.listSend.mockResolvedValue({
      IsTruncated: false,
      Contents: [
        {
          Key: "inspection/req-1/in-flight.mp4",
          LastModified: new Date(),
        },
      ],
    });

    const body = await (await POST(request())).json();

    expect(body.data).toMatchObject({ scanned: 1, tooYoung: 1, orphans: 0 });
  });

  it("deletes orphans with dryRun=false and keeps referenced keys", async () => {
    mocks.listSend.mockResolvedValue(
      page(["inspection/req-1/orphan.mp4", "inspection/req-1/kept.jpg"])
    );
    mocks.deleteR2Objects.mockResolvedValue({ deleted: 1, failed: 0 });

    const body = await (await POST(request("?dryRun=false"))).json();

    expect(mocks.deleteR2Objects).toHaveBeenCalledWith([
      "inspection/req-1/orphan.mp4",
    ]);
    expect(body.data).toMatchObject({ dryRun: false, deleted: 1, failed: 0 });
  });

  it("walks the bounded number of pages and stores where it stopped", async () => {
    // One run is bounded (SWEEP_MAX_PAGES) and resumes from the cursor: page 1
    // says there is more, page 2 is the end of what this run may read, so the
    // cursor it stores is page 1's token — not null, and not page 2's end.
    mocks.listSend.mockImplementation(
      async (command: { input?: { ContinuationToken?: string } }) => {
        if (!command.input?.ContinuationToken) {
          return page(["inspection/req-1/kept.jpg"], {
            truncated: true,
            token: "page-2",
          });
        }
        return page(["inspection/req-1/kept-2.jpg"], {
          truncated: true,
          token: "page-3",
        });
      }
    );

    const body = await (await POST(request())).json();

    expect(body.data).toMatchObject({
      pages: SWEEP_MAX_PAGES,
      passComplete: false,
    });
    expect(mocks.listSend).toHaveBeenCalledTimes(SWEEP_MAX_PAGES);
    expect(mocks.stateSet).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: "page-3" }),
      { merge: true }
    );
  });

  it("clears the cursor when the pass completes", async () => {
    mocks.listSend.mockResolvedValue(page([]));

    await POST(request());

    expect(mocks.stateSet).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: null }),
      { merge: true }
    );
  });

  it("does not advance the cursor when a delete fails", async () => {
    // Page 1 has the object that will not delete; page 2 ends the walk. The
    // cursor must stay where it was so the next run revisits page 1 instead of
    // walking past an object it failed to remove.
    mocks.listSend.mockImplementation(
      async (command: { input?: { ContinuationToken?: string } }) =>
        command.input?.ContinuationToken
          ? page([])
          : page(["inspection/req-1/orphan.mp4"], {
              truncated: true,
              token: "page-2",
            })
    );
    mocks.deleteR2Objects.mockResolvedValue({ deleted: 0, failed: 1 });

    const body = await (await POST(request("?dryRun=false"))).json();

    expect(body.data).toMatchObject({ orphans: 1, deleted: 0, failed: 1 });
    expect(mocks.stateSet).not.toHaveBeenCalled();
  });
});

describe("a staged failure names the step", () => {
  it("reports the stage and the reason instead of a bare INTERNAL_ERROR", async () => {
    // The job's only reader is a CI log. The first real dispatch answered
    // INTERNAL_ERROR and nothing else, which cost three deploy cycles to
    // diagnose; a stage name makes the next one a one-line answer.
    mocks.listSend.mockRejectedValue(new Error("AccessDenied: list denied"));

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toMatchObject({
      success: false,
      code: "SWEEP_STAGE_FAILED",
      stage: "list_objects",
      // The endpoint host prefixes the reason: a jurisdiction or typo mistake
      // in R2_ENDPOINT is invisible without it. The bucket list itself failed
      // here, and the detail says so instead of inventing a list.
      detail:
        "account-123.r2.cloudflarestorage.com: AccessDenied: list denied bucket list unavailable: Error",
    });
  });

  it("reports an empty bucket list as its own answer", async () => {
    // An Admin token that sees NO buckets at all is a different diagnosis
    // from a wrong name: the token's account is empty (or scoping hides
    // everything), so no bucket name in any config could have been right.
    mocks.listSend.mockImplementation((command: unknown) => {
      if (command instanceof ListBucketsCommand) {
        return Promise.resolve({ Buckets: [] });
      }
      return Promise.reject(
        new Error("NoSuchBucket: The specified bucket does not exist.")
      );
    });

    const response = await POST(request("?dryRun=false"));
    const body = await response.json();

    expect(body).toMatchObject({
      code: "SWEEP_STAGE_FAILED",
      detail:
        "account-123.r2.cloudflarestorage.com: NoSuchBucket: The specified bucket does not exist. visible buckets: none",
    });
  });
  it("lists the buckets the token can see when the bucket is not found", async () => {
    // "The specified bucket does not exist" with valid credentials means the
    // token is looking at an account where that bucket is not. The names it
    // CAN see are the one-line answer: wrong account, whitespace-damaged
    // name, or jurisdiction mismatch become visible immediately.
    mocks.listSend.mockImplementation((command: unknown) => {
      if (command instanceof ListBucketsCommand) {
        return Promise.resolve({
          Buckets: [{ Name: "other-bucket" }, { Name: null }],
        });
      }
      return Promise.reject(
        new Error("NoSuchBucket: The specified bucket does not exist.")
      );
    });

    const response = await POST(request("?dryRun=false"));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toMatchObject({
      code: "SWEEP_STAGE_FAILED",
      stage: "list_objects",
      detail:
        'account-123.r2.cloudflarestorage.com: NoSuchBucket: The specified bucket does not exist. visible buckets: ["other-bucket"]',
    });
  });
});

describe("edge cases the walk must survive", () => {
  it("skips a listing entry with no key", async () => {
    // R2 can hand back an entry without a Key; it is not deletable and not an
    // orphan, and it must not crash the pass or count as scanned.
    mocks.listSend.mockResolvedValue({
      IsTruncated: false,
      Contents: [
        { LastModified: old() },
        { Key: "inspection/req-1/kept.jpg", LastModified: old() },
      ],
    });

    const body = await (await POST(request())).json();

    expect(body.data).toMatchObject({ scanned: 1, orphans: 0 });
  });

  it("treats a request document that vanished as unreferenced", async () => {
    // The document read is per request id; a request deleted between listing
    // and reading still leaves its objects orphaned, not crash the walk.
    mocks.listSend.mockResolvedValue(page(["inspection/req-1/orphan.mp4"]));
    mocks.getAll.mockImplementation(async () => [
      { exists: false, id: "req-1" },
    ]);

    const body = await (await POST(request())).json();

    expect(body.data).toMatchObject({ scanned: 1, orphans: 1 });
    expect(body.data.orphanKeys).toEqual(["inspection/req-1/orphan.mp4"]);
  });

  it("lets a failure that is not a stage failure keep its own handler", async () => {
    // Only SweepStageError becomes SWEEP_STAGE_FAILED. A failure outside any
    // stage - here, an SDK response whose shape breaks while the page is being
    // read - is rethrown so the generic handler reports it as itself.
    mocks.listSend.mockResolvedValue({
      get Contents(): unknown {
        throw new Error("malformed page");
      },
    });

    const response = await POST(request());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "INTERNAL_ERROR",
    });
  });
});
