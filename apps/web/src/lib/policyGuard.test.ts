/**
 * Tests for the policy guard — the bridge that makes `can()` load-bearing in
 * route handlers.
 *
 * The critical case is the last one: the guard must DELEGATE to `can()`, not
 * re-implement its logic locally, or a change to the policy table would not
 * change handler behaviour and the whole point of the central table is lost.
 */

import { describe, it, expect, vi, afterEach } from "vitest";

import { deniedByPolicy } from "./policyGuard";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("deniedByPolicy", () => {
  it("lets the owner through on a self-owned resource", () => {
    expect(
      deniedByPolicy(
        "/api/notifications/[notificationId]",
        { uid: "user-a", role: "customer" },
        { ownerId: "user-a" }
      )
    ).toBe(false);
  });

  it("denies a foreign id on a self-owned resource", () => {
    expect(
      deniedByPolicy(
        "/api/notifications/[notificationId]",
        { uid: "user-a", role: "customer" },
        { ownerId: "user-b" }
      )
    ).toBe(true);
  });

  it("denies an ownerless document (an ownerless record is not public)", () => {
    expect(
      deniedByPolicy(
        "/api/notifications/[notificationId]",
        { uid: "user-a", role: "customer" },
        { ownerId: undefined }
      )
    ).toBe(true);
  });

  it("denies a customer on an admin-audience route", () => {
    expect(
      deniedByPolicy("/api/admin/users/[uid]/block", {
        uid: "user-a",
        role: "customer",
      })
    ).toBe(true);
  });

  it("lets an admin through an admin-audience route", () => {
    expect(
      deniedByPolicy("/api/admin/users/[uid]/block", {
        uid: "admin-1",
        role: "admin",
      })
    ).toBe(false);
  });

  it("treats a missing role as customer", () => {
    expect(
      deniedByPolicy("/api/profile", { uid: "user-a", role: undefined })
    ).toBe(false);
    expect(
      deniedByPolicy("/api/admin/users", { uid: "user-a", role: undefined })
    ).toBe(true);
  });

  it("fails closed on a route with no policy entry", () => {
    expect(
      deniedByPolicy("/api/not-a-route", { uid: "user-a", role: "admin" })
    ).toBe(true);
  });

  it("denies a machine (cron) route for any role — the HMAC is the only key", () => {
    expect(
      deniedByPolicy("/api/admin/payments/reconcile", {
        uid: "admin-1",
        role: "admin",
      })
    ).toBe(true);
  });

  it("delegates to can() rather than re-implementing it", async () => {
    const policy = await import("@/config/policy");
    const canSpy = vi.spyOn(policy, "can");

    deniedByPolicy(
      "/api/notifications/[notificationId]",
      { uid: "user-a", role: "customer" },
      { ownerId: "user-a" }
    );

    expect(canSpy).toHaveBeenCalledWith(
      { role: "customer", uid: "user-a" },
      "/api/notifications/[notificationId]",
      { ownerId: "user-a" }
    );
  });
});
