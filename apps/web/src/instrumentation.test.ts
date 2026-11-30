/**
 * `instrumentation.ts` — the startup hook.
 *
 * Its whole job is wiring: run the required-env validation, then report the two
 * degraded configurations (no shared rate-limit store, App Check enforced with
 * no site key). Both reporters are warning-only by design — a configuration
 * problem must show up in `/api/health`, not take the deployment's sign-in page
 * down with it — so the property worth testing is that `register` calls them and
 * does not swallow a hard validation failure.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const hooks = vi.hoisted(() => ({
  validate: vi.fn(),
  reportRateLimit: vi.fn(),
  reportAppCheck: vi.fn(),
  reportIndiaPost: vi.fn(),
  assertRoutes: vi.fn(),
  denylistOpenRequested: vi.fn(() => false),
  denylistMode: vi.fn((): "open" | "closed" => "closed"),
}));

vi.mock("@/config/env", () => ({
  validateProductionRequiredEnv: hooks.validate,
  // Production boot is what arms the boot-time checks below, so the hook must
  // see a defined value rather than the mock module's missing export.
  isProduction: true,
}));

vi.mock("@/lib/redisRateLimiter", () => ({
  reportRateLimitStoreStatus: hooks.reportRateLimit,
  /** The E2E disable switch; these tests exercise the other boot reports. */
  isRateLimitingDisabled: () => false,
  createSharedRateLimiter: vi.fn(() => ({
    record: vi.fn().mockResolvedValue({
      ok: true,
      limit: 100,
      remaining: 100,
      reset: Date.now() + 60000,
    }),
    getErrorCounts: vi.fn(() => []),
  })),
}));

vi.mock("@/lib/appCheck", () => ({
  reportAppCheckStatus: hooks.reportAppCheck,
  appCheckLogger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

// The carrier status reporter is imported dynamically (Node runtime only), so
// it needs its own stub: the real module pulls in @/config/env's serverEnv,
// which this file's env mock does not provide.
vi.mock("@/features/shipments/carriers", () => ({
  reportIndiaPostStatus: hooks.reportIndiaPost,
}));

// The real module walks src/app/api on disk; the boot behaviour under test is
// what register() does with its verdict, not the walk itself (which
// routeClassification.test.ts covers against the real tree).
vi.mock("@/config/routeClassification", () => ({
  assertAllRoutesClassified: hooks.assertRoutes,
}));

// The denylist ack gate is what this file's boot-log test exercises; the
// module's own semantics are covered in mfaDenylist.test.ts.
vi.mock("@/lib/mfaDenylist", () => ({
  denylistOpenRequested: hooks.denylistOpenRequested,
  denylistMode: hooks.denylistMode,
}));

import { register } from "./instrumentation";

beforeEach(() => {
  hooks.validate.mockReset();
  hooks.reportRateLimit.mockReset();
  hooks.reportAppCheck.mockReset();
  hooks.reportIndiaPost.mockReset();
  hooks.assertRoutes.mockReset();
  hooks.assertRoutes.mockReturnValue({ checked: 75 });
  hooks.denylistOpenRequested.mockReset().mockReturnValue(false);
  hooks.denylistMode.mockReset().mockReturnValue("closed");
});

describe("register", () => {
  it("validates env, then reports both degraded configurations", async () => {
    await register();

    expect(hooks.validate).toHaveBeenCalledTimes(1);
    expect(hooks.assertRoutes).toHaveBeenCalledTimes(1);
    expect(hooks.reportRateLimit).toHaveBeenCalledTimes(1);
    expect(hooks.reportAppCheck).toHaveBeenCalledTimes(1);
    expect(hooks.reportIndiaPost).toHaveBeenCalledTimes(1);

    // Order matters: a missing required variable is a boot failure, so it must
    // raise before the warning-only reporters run.
    expect(hooks.validate.mock.invocationCallOrder[0]).toBeLessThan(
      hooks.reportRateLimit.mock.invocationCallOrder[0]
    );
    expect(hooks.reportRateLimit.mock.invocationCallOrder[0]).toBeLessThan(
      hooks.reportAppCheck.mock.invocationCallOrder[0]
    );
  });

  it("exits the process instead of continuing to boot", async () => {
    // Mock the exit so the assertion does not take the test worker down with it.
    const exit = vi.spyOn(process, "exit").mockImplementation(((
      code?: number
    ) => {
      throw new Error(`process.exit(${code})`);
    }) as never);

    hooks.validate.mockImplementation(() => {
      throw new Error("Missing required env: PAYPAL_WEBHOOK_ID");
    });

    // A throw alone leaves Next serving 500s; the process has to die so the
    // platform fails the deployment.
    await expect(register()).rejects.toThrow("process.exit(1)");
    expect(exit).toHaveBeenCalledWith(1);
    expect(hooks.reportRateLimit).not.toHaveBeenCalled();
    expect(hooks.reportAppCheck).not.toHaveBeenCalled();

    exit.mockRestore();
  });

  it("rethrows instead of exiting on the edge runtime, which has no process.exit", async () => {
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as never);
    const previousRuntime = process.env.NEXT_RUNTIME;
    process.env.NEXT_RUNTIME = "edge";

    hooks.validate.mockImplementation(() => {
      throw new Error("Missing required env: PAYPAL_WEBHOOK_ID");
    });

    try {
      await expect(register()).rejects.toThrow("PAYPAL_WEBHOOK_ID");
      expect(exit).not.toHaveBeenCalled();
      // The enumerator needs node:fs, so the edge runtime must skip it (and
      // reportAppCheck still runs: the throw happens before it).
      expect(hooks.assertRoutes).not.toHaveBeenCalled();
    } finally {
      exit.mockRestore();
      if (previousRuntime === undefined) delete process.env.NEXT_RUNTIME;
      else process.env.NEXT_RUNTIME = previousRuntime;
    }
    // This branch runs the whole edge boot path, which is already ~2s alone
    // and crossed the 5s default once coverage instrumentation was on.
  }, 15_000);

  it("fails the boot when an API route is unclassified", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation(((
      code?: number
    ) => {
      throw new Error(`process.exit(${code})`);
    }) as never);

    // The proxy answers 500 for an unclassified route, so a missing entry is a
    // broken endpoint: booting anyway would deploy it behind a green health check.
    hooks.assertRoutes.mockImplementation(() => {
      throw new Error("Unclassified API routes (1): /api/new-thing");
    });

    await expect(register()).rejects.toThrow("process.exit(1)");
    expect(exit).toHaveBeenCalledWith(1);

    exit.mockRestore();
  });

  it("logs the unacknowledged production denylist open once at boot", async () => {
    // A production deployment carrying MFA_DENYLIST_DEGRADED_MODE=open without
    // MFA_DENYLIST_DEGRADED_ACK=1 runs the revocation breaker fail-closed no
    // matter what the environment says. Silent fail-closed is still a
    // configuration the operator believes is something else, so the boot has
    // to say it once — /api/health's `requestedOpen` carries it after that.
    hooks.denylistOpenRequested.mockReturnValue(true);
    hooks.denylistMode.mockReturnValue("closed");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      await register();

      const denylistLines = errorSpy.mock.calls
        .map(([line]) => String(line))
        .filter((line) => line.includes("MFA_DENYLIST_DEGRADED_ACK"));
      expect(denylistLines).toHaveLength(1);
      expect(denylistLines[0]).toContain("fail-closed");
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("stays quiet when the denylist open is absent or acknowledged", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      // Requested and acknowledged: the breaker really is open, nothing to say.
      hooks.denylistOpenRequested.mockReturnValue(true);
      hooks.denylistMode.mockReturnValue("open");
      await register();

      // Not requested at all: the default posture, nothing to say.
      hooks.denylistOpenRequested.mockReturnValue(false);
      hooks.denylistMode.mockReturnValue("closed");
      await register();

      const denylistLines = errorSpy.mock.calls
        .map(([line]) => String(line))
        .filter((line) => line.includes("MFA_DENYLIST_DEGRADED_ACK"));
      expect(denylistLines).toHaveLength(0);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
