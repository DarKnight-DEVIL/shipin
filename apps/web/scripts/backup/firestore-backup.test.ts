/**
 * The backup format has to round-trip: the day it is needed is the wrong day to
 * discover that DocumentReferences serialised as `{}` or that retention deleted
 * the wrong snapshot.
 */

import { describe, expect, it } from "vitest";

import {
  backupsToPrune,
  backupObjectKey,
  serializeBackupValue,
  stampFromKey,
} from "./firestore-backup";

class FakeTimestamp {
  constructor(
    readonly seconds: number,
    readonly nanoseconds: number
  ) {}
  toDate() {
    return new Date(this.seconds * 1000);
  }
}

class FakeReference {
  readonly firestore = {};
  constructor(readonly path: string) {}
}

class FakeGeoPoint {
  constructor(
    readonly latitude: number,
    readonly longitude: number
  ) {}
}

class FakeBytes {
  constructor(private readonly bytes: Buffer) {}
  toBase64() {
    return this.bytes.toString("base64");
  }
}

describe("serializeBackupValue", () => {
  it("keeps a reference's path instead of collapsing it to {}", () => {
    // JSON.stringify(new DocumentReference(...)) is `{}` - a silent hole in any
    // snapshot that does not tag it.
    expect(
      serializeBackupValue({ requestId: new FakeReference("requests/req-1") })
    ).toEqual({
      requestId: { __type: "reference", path: "requests/req-1" },
    });
  });

  it("tags timestamps, geopoints and bytes", () => {
    expect(
      serializeBackupValue({
        at: new FakeTimestamp(1_700_000_000, 5),
        where: new FakeGeoPoint(19.07, 72.87),
        blob: new FakeBytes(Buffer.from("hi")),
      })
    ).toEqual({
      at: { __type: "timestamp", seconds: 1_700_000_000, nanoseconds: 5 },
      where: { __type: "geopoint", latitude: 19.07, longitude: 72.87 },
      blob: { __type: "bytes", base64: "aGk=" },
    });
  });

  it("recurses through arrays and nested maps", () => {
    expect(
      serializeBackupValue({
        list: [{ when: new FakeTimestamp(1, 0) }],
        map: { inner: { ref: new FakeReference("users/u1") } },
      })
    ).toEqual({
      list: [{ when: { __type: "timestamp", seconds: 1, nanoseconds: 0 } }],
      map: { inner: { ref: { __type: "reference", path: "users/u1" } } },
    });
  });

  it("leaves primitives alone", () => {
    expect(serializeBackupValue({ n: 1, s: "x", b: true, z: null })).toEqual({
      n: 1,
      s: "x",
      b: true,
      z: null,
    });
  });
});

describe("backupObjectKey", () => {
  it("is sortable and parseable back to its stamp", () => {
    const stamp = new Date("2026-11-28T14:05:09.000Z");
    const key = backupObjectKey(stamp);

    expect(key).toBe("backups/2026-11-28T14-05-09Z.json.gz");
    expect(stampFromKey(key)).toBe("2026-11-28T14-05-09Z");
  });

  it("ignores keys that are not snapshots", () => {
    expect(stampFromKey("inspection/req-1/photo.webp")).toBeNull();
    expect(stampFromKey("backups/notes.txt")).toBeNull();
  });
});

describe("backupsToPrune", () => {
  const now = new Date("2026-11-28T03:00:00Z");

  it("keeps everything inside the window", () => {
    const keys = [
      "backups/2026-11-27T02-40-00Z.json.gz",
      "backups/2026-11-28T02-40-00Z.json.gz",
    ];

    expect(backupsToPrune(keys, now, 30)).toEqual([]);
  });

  it("prunes only what fell out of the window", () => {
    const keys = [
      "backups/2026-10-01T02-40-00Z.json.gz", // 58 days old
      "backups/2026-11-20T02-40-00Z.json.gz", // 8 days old
    ];

    expect(backupsToPrune(keys, now, 30)).toEqual([
      "backups/2026-10-01T02-40-00Z.json.gz",
    ]);
  });

  it("never prunes something it cannot date", () => {
    expect(backupsToPrune(["backups/manual-copy.json.gz"], now, 30)).toEqual([]);
  });
});
