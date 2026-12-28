import { beforeEach, describe, expect, it } from "vitest";

import {
  clearHealthResponseCacheForTests,
  getCachedHealthResponse,
  HEALTH_CACHE_TTL_MS,
  setCachedHealthResponse,
} from "./healthResponseCache";

describe("healthResponseCache", () => {
  beforeEach(() => {
    clearHealthResponseCacheForTests();
  });

  it("returns null when nothing is cached", () => {
    expect(getCachedHealthResponse()).toBeNull();
  });

  it("returns the body while it is fresh", () => {
    setCachedHealthResponse('{"status":"healthy"}', 1000, 10_000);
    expect(getCachedHealthResponse(10_500)).toBe('{"status":"healthy"}');
  });

  it("expires the body after the TTL", () => {
    setCachedHealthResponse('{"status":"healthy"}', 1000, 10_000);
    expect(getCachedHealthResponse(11_000)).toBeNull();
    expect(getCachedHealthResponse(12_000)).toBeNull();
  });

  it("uses the 15-second default TTL", () => {
    expect(HEALTH_CACHE_TTL_MS).toBe(15_000);
    setCachedHealthResponse("body", undefined, 0);
    expect(getCachedHealthResponse(14_999)).toBe("body");
    expect(getCachedHealthResponse(15_000)).toBeNull();
  });

  it("clear() forgets a fresh entry", () => {
    setCachedHealthResponse("body");
    clearHealthResponseCacheForTests();
    expect(getCachedHealthResponse()).toBeNull();
  });
});
