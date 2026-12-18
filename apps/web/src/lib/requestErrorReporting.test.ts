import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  scope: {
    setSDKProcessingMetadata: vi.fn(),
    setContext: vi.fn(),
    setTransactionName: vi.fn(),
  },
  captureException: vi.fn(),
  withScope: vi.fn(),
}));

vi.mock("@sentry/nextjs/cloudflare", () => ({
  withScope: (callback: (scope: typeof state.scope) => void) => {
    state.withScope();
    callback(state.scope);
  },
  captureException: (...args: unknown[]) => state.captureException(...args),
}));

import {
  isPrerenderControlFlowError,
  reportRequestError,
} from "./requestErrorReporting";

const request = {
  method: "GET",
  path: "/shipments/abc",
  headers: { "user-agent": "vitest" },
};

const context = {
  routerKind: "App Router",
  routePath: "/shipments/[id]",
  routeType: "render",
};

describe("requestErrorReporting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("captures the error with the nextjs context and the on_request_error mechanism", () => {
    const error = new Error("boom");

    reportRequestError(error, request, context);

    expect(state.captureException).toHaveBeenCalledWith(error, {
      mechanism: {
        handled: false,
        type: "auto.function.nextjs.on_request_error",
      },
    });
    expect(state.scope.setSDKProcessingMetadata).toHaveBeenCalledWith({
      normalizedRequest: {
        headers: request.headers,
        method: "GET",
      },
    });
    expect(state.scope.setContext).toHaveBeenCalledWith("nextjs", {
      request_path: "/shipments/abc",
      router_kind: "App Router",
      router_path: "/shipments/[id]",
      route_type: "render",
    });
    expect(state.scope.setTransactionName).toHaveBeenCalledWith(
      "GET /shipments/[id]"
    );
  });

  it("skips request metadata when the hook passes no request", () => {
    const error = new Error("boom");

    reportRequestError(error, undefined, undefined);

    expect(state.scope.setSDKProcessingMetadata).not.toHaveBeenCalled();
    expect(state.captureException).toHaveBeenCalledTimes(1);
  });

  it.each([
    "NEXT_PRERENDER_INTERRUPTED",
    "DYNAMIC_SERVER_USAGE",
    "BAILOUT_TO_CLIENT_SIDE_RENDERING",
    "HANGING_PROMISE_REJECTION",
  ])("ignores the prerender control-flow digest %s", (digest) => {
    const error = Object.assign(new Error("control flow"), { digest });

    reportRequestError(error, request, context);

    expect(state.captureException).not.toHaveBeenCalled();
  });

  it("walks the cause chain for a control-flow digest", () => {
    const root = Object.assign(new Error("render bailout"), {
      digest: "DYNAMIC_SERVER_USAGE",
    });
    const wrapper = new Error("wrapped", { cause: root });

    expect(isPrerenderControlFlowError(wrapper)).toBe(true);
    reportRequestError(wrapper, request, context);
    expect(state.captureException).not.toHaveBeenCalled();
  });

  it("stops walking after five causes and still reports", () => {
    let error: unknown = Object.assign(new Error("deep"), {
      digest: "DYNAMIC_SERVER_USAGE",
    });
    for (let i = 0; i < 6; i += 1) {
      error = new Error("wrapper", { cause: error });
    }

    expect(isPrerenderControlFlowError(error)).toBe(false);
  });

  it("treats real errors and non-object throws as reportable", () => {
    expect(isPrerenderControlFlowError(new Error("real"))).toBe(false);
    expect(isPrerenderControlFlowError("string throw")).toBe(false);
    expect(isPrerenderControlFlowError(null)).toBe(false);
    expect(isPrerenderControlFlowError({ digest: 42 })).toBe(false);
  });

  it("captures a non-Error throw and never throws if the tracker does", () => {
    state.captureException.mockImplementationOnce(() => {
      throw new Error("tracker down");
    });

    expect(() =>
      reportRequestError("string throw", request, context)
    ).not.toThrow();
    expect(state.captureException).toHaveBeenCalledWith("string throw", {
      mechanism: {
        handled: false,
        type: "auto.function.nextjs.on_request_error",
      },
    });
  });
});
