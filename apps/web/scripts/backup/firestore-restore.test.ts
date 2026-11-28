/**
 * The decoder must be the exact inverse of the backup encoder: the day it is
 * needed is the wrong day to discover a field shape mismatch.
 */

import { describe, expect, it, vi } from "vitest";

import {
  decodeBackupValue,
  isEncodedValue,
  restoreBatches,
} from "./firestore-restore";
import { serializeBackupValue } from "./firestore-backup";

const ctx = {
  timestamp: vi.fn(({ seconds, nanoseconds }) => ({
    timestamp: seconds,
    nanoseconds,
  })),
  reference: vi.fn((path: string) => ({ reference: path })),
  geopoint: vi.fn(({ latitude, longitude }) => ({
    geopoint: [latitude, longitude],
  })),
  bytes: vi.fn((base64: string) => ({ bytes: base64 })),
};

describe("decodeBackupValue", () => {
  it("rebuilds each tagged type through its constructor", () => {
    const decoded = decodeBackupValue(
      {
        at: { __type: "timestamp", seconds: 1700000000, nanoseconds: 5 },
        ref: { __type: "reference", path: "requests/req-1" },
        where: { __type: "geopoint", latitude: 19.07, longitude: 72.87 },
        blob: { __type: "bytes", base64: "aGk=" },
      },
      ctx
    );

    expect(decoded).toEqual({
      at: { timestamp: 1700000000, nanoseconds: 5 },
      ref: { reference: "requests/req-1" },
      where: { geopoint: [19.07, 72.87] },
      blob: { bytes: "aGk=" },
    });
  });

  it("is the inverse of the encoder for a mixed document", () => {
    const encoded = serializeBackupValue({
      n: 1,
      s: "text",
      b: true,
      list: [{ __type: "timestamp", seconds: 1, nanoseconds: 0 }],
      ref: { __type: "reference", path: "users/u1" },
    });

    // encode → decode → encode is a fixed point when the inverse is correct.
    const decoded = decodeBackupValue(encoded, {
      timestamp: ({ seconds, nanoseconds }) => ({
        __type: "timestamp",
        seconds,
        nanoseconds,
      }),
      reference: (path) => ({ __type: "reference", path }),
      geopoint: ({ latitude, longitude }) => ({
        __type: "geopoint",
        latitude,
        longitude,
      }),
      bytes: (base64) => ({ __type: "bytes", base64 }),
    });

    expect(serializeBackupValue(decoded)).toEqual(encoded);
  });

  it("leaves untagged values alone", () => {
    expect(decodeBackupValue({ plain: "value", n: 2 }, ctx)).toEqual({
      plain: "value",
      n: 2,
    });
  });

  it("recognises only real tags", () => {
    expect(isEncodedValue({ __type: "timestamp" })).toBe(true);
    expect(isEncodedValue({ __type: 5 })).toBe(false);
    expect(isEncodedValue({ plain: true })).toBe(false);
    expect(isEncodedValue(null)).toBe(false);
  });
});

describe("restoreBatches", () => {
  it("never exceeds the Firestore write limit", () => {
    const docs = Array.from({ length: 950 }, (_, i) => i);
    const batches = restoreBatches(docs);

    expect(batches.map((batch) => batch.length)).toEqual([400, 400, 150]);
    expect(batches.flat()).toEqual(docs);
  });
});
