/**
 * Report an unhandled request error from Next.js's `onRequestError` hook.
 *
 * Why this exists instead of `Sentry.captureRequestError`: that helper lives
 * in the Node build of `@sentry/nextjs`, which Turbopack compiles into the
 * Workers server bundle as two ~1.4 MB chunks even though nothing initialises
 * it under workerd (the client there comes from `worker.ts` through
 * `@sentry/nextjs/cloudflare`). Turbopack's `resolveAlias` only supports the
 * `browser` condition, so the only way to drop those chunks is not to import
 * the Node build at all.
 *
 * This re-creates what the helper did on the Cloudflare client: attach the
 * request and route context to the scope and capture with the standard
 * `auto.function.nextjs.on_request_error` mechanism. Prerender control-flow
 * "errors" that Next throws to steer rendering are filtered out with the same
 * digests the SDK ignores, so a suspended static page never pages anyone.
 */

import * as Sentry from "@sentry/nextjs/cloudflare";

/** Digests Next attaches to throws that are render control flow, not failures. */
const PRERENDER_CONTROL_FLOW_DIGESTS = new Set([
  "HANGING_PROMISE_REJECTION",
  "NEXT_PRERENDER_INTERRUPTED",
  "DYNAMIC_SERVER_USAGE",
  "BAILOUT_TO_CLIENT_SIDE_RENDERING",
]);

const MAX_CAUSE_DEPTH = 5;

function digestOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const digest = (error as { digest?: unknown }).digest;
  return typeof digest === "string" ? digest : undefined;
}

/**
 * True when the error, or anything in its `cause` chain, carries a digest
 * from `PRERENDER_CONTROL_FLOW_DIGESTS`.
 */
export function isPrerenderControlFlowError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    const digest = digestOf(current);
    if (digest && PRERENDER_CONTROL_FLOW_DIGESTS.has(digest)) return true;
    if (typeof current !== "object" || current === null) return false;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** The parts of the Next.js `RequestError` hook arguments this module reads. */
export interface RequestErrorRequest {
  method?: string;
  path?: string;
  headers?: Record<string, string>;
}

export interface RequestErrorContext {
  routerKind?: string;
  routePath?: string;
  routeType?: string;
}

/**
 * Capture one `onRequestError` invocation. Never throws: reporting a failure
 * must not turn one broken request into two.
 */
export function reportRequestError(
  error: unknown,
  request: RequestErrorRequest | undefined,
  context: RequestErrorContext | undefined
): void {
  if (isPrerenderControlFlowError(error)) return;

  try {
    Sentry.withScope((scope) => {
      if (request?.headers || request?.method) {
        scope.setSDKProcessingMetadata({
          normalizedRequest: {
            headers: request.headers,
            method: request.method,
          },
        });
      }
      scope.setContext("nextjs", {
        request_path: request?.path,
        router_kind: context?.routerKind,
        router_path: context?.routePath,
        route_type: context?.routeType,
      });
      scope.setTransactionName(`${request?.method} ${context?.routePath}`);
      Sentry.captureException(error, {
        mechanism: {
          handled: false,
          type: "auto.function.nextjs.on_request_error",
        },
      });
    });
  } catch {
    // Never let the tracker break the request it is reporting on.
  }
}
