import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST as blockUser } from "@/app/api/admin/users/[uid]/block/route";
import { GET as report } from "@/app/api/admin/reports/[type]/route";
import { PATCH as patchNotification } from "@/app/api/notifications/[notificationId]/route";
import { POST as createOrder } from "@/app/api/paypal/create-order/route";
import { policyFor } from "@/config/policy";

/**
 * Cross-tenant behaviour, driven by the same matrix as docs/permissions.md.
 *
 * Each case names a policy path from `@/config/policy`; the test fails if the
 * path is not declared, so a new route cannot be covered here without also
 * being in the matrix. The three status codes are the contract:
 *
 *   - anonymous               → 401
 *   - customer on an admin route → 403
 *   - customer A on B's resource → 404 (never 403: the id is not an oracle)
 */

const state = vi.hoisted(() => ({
  role: "anonymous" as "anonymous" | "customer" | "admin",
  uid: "user-a",
  documents: new Map<string, Record<string, unknown>>(),
  notificationUpdates: [] as unknown[],
}));

vi.mock("@/lib/auth", async () => {
  const { NextResponse } = await import("next/server");

  return {
    requireAuthWithProfile: async () => {
      if (state.role === "anonymous") {
        return NextResponse.json(
          { success: false, code: "AUTHENTICATION_REQUIRED" },
          { status: 401 }
        );
      }

      return { profile: { uid: state.uid, role: state.role } };
    },
  };
});

vi.mock("@/lib/adminAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adminAuth")>();

  return {
    ...actual,
    requireAdmin: async () => {
      if (state.role === "anonymous") {
        throw new Error("AUTHENTICATION_REQUIRED");
      }
      if (state.role !== "admin") {
        throw new Error("ADMIN_ACCESS_REQUIRED");
      }
      return { uid: state.uid, mfaVerified: true };
    },
  };
});

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () => {
          const data = state.documents.get(`${name}/${id}`);

          return {
            exists: data !== undefined,
            data: () => data,
            ref: `${name}/${id}`,
          };
        },
        update: async (patch: unknown) => {
          state.notificationUpdates.push(patch);
        },
      }),
    }),
  },
}));

const notificationRequest = () =>
  new NextRequest("http://localhost/api/notifications/notif_0001", {
    method: "PATCH",
  });

const notificationContext = {
  params: Promise.resolve({ notificationId: "notif_0001" }),
};

beforeEach(() => {
  state.role = "anonymous";
  state.uid = "user-a";
  state.documents.clear();
  state.notificationUpdates = [];
});

describe("authorization matrix behaviour", () => {
  const cases: Array<{
    name: string;
    policyPath: string;
    role: "anonymous" | "customer" | "admin";
    run: () => Promise<Response>;
    expected: number;
  }> = [
    {
      name: "anonymous cannot read the notifications API",
      policyPath: "/api/notifications/[notificationId]",
      role: "anonymous",
      run: () => patchNotification(notificationRequest(), notificationContext),
      expected: 401,
    },
    {
      name: "customer cannot call an admin user-management route",
      policyPath: "/api/admin/users/[uid]/block",
      role: "customer",
      run: () =>
        blockUser(
          new NextRequest("http://localhost/api/admin/users/user-b/block", {
            method: "POST",
          }),
          { params: Promise.resolve({ uid: "user-b" }) }
        ),
      expected: 403,
    },
    {
      name: "anonymous cannot call an admin user-management route",
      policyPath: "/api/admin/users/[uid]/block",
      role: "anonymous",
      run: () =>
        blockUser(
          new NextRequest("http://localhost/api/admin/users/user-b/block", {
            method: "POST",
          }),
          { params: Promise.resolve({ uid: "user-b" }) }
        ),
      expected: 401,
    },
    {
      name: "customer cannot export admin reports",
      policyPath: "/api/admin/reports/[type]",
      role: "customer",
      run: () =>
        report(new NextRequest("http://localhost/api/admin/reports/requests"), {
          params: Promise.resolve({ type: "requests" }),
        }),
      expected: 403,
    },
    {
      name: "anonymous cannot export admin reports",
      policyPath: "/api/admin/reports/[type]",
      role: "anonymous",
      run: () =>
        report(new NextRequest("http://localhost/api/admin/reports/requests"), {
          params: Promise.resolve({ type: "requests" }),
        }),
      expected: 401,
    },
    {
      name: "anonymous cannot create a PayPal order",
      policyPath: "/api/paypal/create-order",
      role: "anonymous",
      run: () =>
        createOrder(
          new NextRequest("http://localhost/api/paypal/create-order", {
            method: "POST",
            body: JSON.stringify({ requestId: "request_1", amount: 10 }),
          })
        ),
      expected: 401,
    },
    {
      name: "customer A gets 404 for customer B's notification",
      policyPath: "/api/notifications/[notificationId]",
      role: "customer",
      run: () => {
        state.documents.set("notifications/notif_0001", {
          userId: "user-b",
        });
        return patchNotification(notificationRequest(), notificationContext);
      },
      expected: 404,
    },
    {
      name: "customer A can mark their own notification read",
      policyPath: "/api/notifications/[notificationId]",
      role: "customer",
      run: () => {
        state.documents.set("notifications/notif_0001", {
          userId: "user-a",
        });
        return patchNotification(notificationRequest(), notificationContext);
      },
      expected: 200,
    },
  ];

  it.each(cases)("$name", async ({ policyPath, role, run, expected }) => {
    expect(
      policyFor(policyPath),
      `${policyPath} is not in the policy matrix`
    ).toBeDefined();

    state.role = role;

    const response = await run();

    expect(response.status).toBe(expected);
  });

  it("does not touch the document when the caller is anonymous", async () => {
    await patchNotification(notificationRequest(), notificationContext);

    expect(state.notificationUpdates).toEqual([]);
  });
});
