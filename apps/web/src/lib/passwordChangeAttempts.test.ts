import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  data: undefined as Record<string, unknown> | undefined,
}));

vi.mock("@/lib/mfaSecrets", () => ({
  userSecretsRef: () => ({
    set: async (value: Record<string, unknown>) => {
      mocks.data = { ...(mocks.data ?? {}), ...value };
    },
  }),
}));

/*
 * A one-document Firestore stand-in. `runTransaction` calls the callback with
 * get/set over that document, which is all this module uses.
 */
vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    runTransaction: async (fn: (transaction: unknown) => Promise<unknown>) =>
      fn({
        get: async () => ({
          exists: mocks.data !== undefined,
          data: () => mocks.data,
        }),
        set: (_ref: unknown, value: Record<string, unknown>) => {
          mocks.data = { ...(mocks.data ?? {}), ...value };
        },
      }),
  },
}));

import {
  CURRENT_PASSWORD_LOCKOUT_MS,
  MAX_CURRENT_PASSWORD_ATTEMPTS,
  clearCurrentPasswordAttempts,
  refundCurrentPasswordAttempt,
  reserveCurrentPasswordAttempt,
} from "./passwordChangeAttempts";

const storedAttempts = () =>
  (mocks.data?.passwordChange as { attempts: number } | undefined)?.attempts;

beforeEach(() => {
  mocks.data = undefined;
});

describe("current-password attempt budget", () => {
  it("allows five attempts and refuses the sixth", async () => {
    const now = 1_000_000;

    for (let i = 0; i < MAX_CURRENT_PASSWORD_ATTEMPTS; i += 1) {
      await expect(
        reserveCurrentPasswordAttempt("user-1", now)
      ).resolves.toEqual({
        allowed: true,
        attempts: i + 1,
      });
    }

    const refused = await reserveCurrentPasswordAttempt("user-1", now);

    expect(refused.allowed).toBe(false);
    if (!refused.allowed) {
      expect(refused.retryAfterMs).toBe(CURRENT_PASSWORD_LOCKOUT_MS);
    }
    // A refused reservation must not consume anything.
    expect(storedAttempts()).toBe(MAX_CURRENT_PASSWORD_ATTEMPTS);
  });

  it("starts a fresh budget once the window has elapsed", async () => {
    const now = 2_000_000;

    for (let i = 0; i < MAX_CURRENT_PASSWORD_ATTEMPTS; i += 1) {
      await reserveCurrentPasswordAttempt("user-1", now);
    }

    const afterWindow = await reserveCurrentPasswordAttempt(
      "user-1",
      now + CURRENT_PASSWORD_LOCKOUT_MS
    );

    expect(afterWindow).toEqual({ allowed: true, attempts: 1 });
  });

  it("clears the budget after a correct password", async () => {
    const now = 4_000_000;

    for (let i = 0; i < MAX_CURRENT_PASSWORD_ATTEMPTS; i += 1) {
      await reserveCurrentPasswordAttempt("user-1", now);
    }

    await clearCurrentPasswordAttempts("user-1");

    expect(storedAttempts()).toBe(0);
    await expect(reserveCurrentPasswordAttempt("user-1", now)).resolves.toEqual(
      { allowed: true, attempts: 1 }
    );
  });

  it("gives a reservation back when the check never judged the password", async () => {
    const now = 5_000_000;

    await reserveCurrentPasswordAttempt("user-1", now);
    await reserveCurrentPasswordAttempt("user-1", now);
    await refundCurrentPasswordAttempt("user-1");

    expect(storedAttempts()).toBe(1);
    await expect(reserveCurrentPasswordAttempt("user-1", now)).resolves.toEqual(
      { allowed: true, attempts: 2 }
    );
  });

  it("never refunds below zero", async () => {
    await refundCurrentPasswordAttempt("user-1");

    expect(storedAttempts()).toBe(0);
  });
});
