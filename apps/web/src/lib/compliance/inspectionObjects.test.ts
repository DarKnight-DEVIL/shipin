import { describe, expect, it } from "vitest";

import {
  INSPECTION_ORPHAN_GRACE_MS,
  partitionOrphans,
  requestIdFromInspectionKey,
  requestIdsIn,
  selectCandidates,
} from "./inspectionObjects";

const NOW = new Date("2026-12-06T12:00:00Z");
const OLD = new Date(NOW.getTime() - INSPECTION_ORPHAN_GRACE_MS - 1000);

describe("requestIdFromInspectionKey", () => {
  it("reads the request folder", () => {
    expect(requestIdFromInspectionKey("inspection/req-1/abc.mp4")).toBe(
      "req-1"
    );
  });

  it("refuses other prefixes and a bare prefix", () => {
    expect(requestIdFromInspectionKey("labels/req-1/abc.pdf")).toBeNull();
    expect(requestIdFromInspectionKey("inspection/")).toBeNull();
    expect(requestIdFromInspectionKey("inspection/req-1/")).toBeNull();
  });
});

describe("selectCandidates", () => {
  it("keeps an old object under a request folder", () => {
    const selection = selectCandidates(
      [{ key: "inspection/req-1/a.mp4", lastModified: OLD }],
      NOW
    );

    expect(selection.candidates).toEqual(["inspection/req-1/a.mp4"]);
    expect(selection.tooYoung).toBe(0);
  });

  it("skips an upload inside the grace window", () => {
    const selection = selectCandidates(
      [{ key: "inspection/req-1/a.mp4", lastModified: NOW }],
      NOW
    );

    expect(selection.candidates).toEqual([]);
    expect(selection.tooYoung).toBe(1);
  });

  it("skips an object whose age cannot be established", () => {
    const selection = selectCandidates(
      [{ key: "inspection/req-1/a.mp4", lastModified: null }],
      NOW
    );

    expect(selection.candidates).toEqual([]);
    expect(selection.tooYoung).toBe(1);
  });

  it("counts keys that can never be referenced", () => {
    const selection = selectCandidates(
      [{ key: "inspection/loose-file.mp4", lastModified: OLD }],
      NOW
    );

    expect(selection.candidates).toEqual([]);
    expect(selection.unparseable).toBe(1);
  });
});

describe("partitionOrphans", () => {
  it("keeps every key a document lists and returns the rest", () => {
    const { orphans, referenced } = partitionOrphans(
      ["inspection/a/1.mp4", "inspection/a/2.mp4", "inspection/b/3.jpg"],
      new Set(["inspection/a/1.mp4", "inspection/b/3.jpg"])
    );

    expect(orphans).toEqual(["inspection/a/2.mp4"]);
    expect(referenced).toBe(2);
  });

  it("treats a key listed only under another request as unreferenced", () => {
    const { orphans } = partitionOrphans(
      ["inspection/a/1.mp4"],
      new Set(["inspection/b/1.mp4"])
    );

    expect(orphans).toEqual(["inspection/a/1.mp4"]);
  });
});

describe("requestIdsIn", () => {
  it("returns each request once", () => {
    expect(
      requestIdsIn([
        "inspection/a/1.mp4",
        "inspection/a/2.jpg",
        "inspection/b/3.mp4",
      ])
    ).toEqual(["a", "b"]);
  });
});
