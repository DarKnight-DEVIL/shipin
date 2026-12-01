import { NextResponse } from "next/server";

import { childLogger } from "../../../../lib/logger";

import { withErrorHandler } from "@/utils/errors";

import {
  loginRateLimiter,
  isRateLimited,
  addRateLimitHeaders,
} from "@/lib/rateLimiter";
import {
  LOGIN_DEVICE_COOKIE,
  createDeviceCookie,
  evaluateLoginRisk,
  issueDeviceId,
  recordLoginAttempt,
  recordLoginFailure,
  verifyDeviceCookie,
} from "@/lib/loginRisk";

interface LoginIntentBody {
  /** Optional: the account being attempted, hashed before it reaches the store. */
  email?: string;
  /** The client reporting that Firebase rejected the credentials it just sent. */
  outcome?: "failure";
}

/** A missing or malformed body is normal: the Google flow sends none. */
async function readBody(request: Request): Promise<LoginIntentBody> {
  try {
    const parsed: unknown = await request.json();

    if (typeof parsed !== "object" || parsed === null) return {};

    const record = parsed as Record<string, unknown>;

    return {
      email:
        typeof record.email === "string"
          ? record.email.trim().slice(0, 254)
          : undefined,
      outcome: record.outcome === "failure" ? "failure" : undefined,
    };
  } catch {
    return {};
  }
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }

  return null;
}

/** Set the device cookie only when this request had to mint one. */
function attachDeviceCookie(
  response: NextResponse,
  deviceId: string | null
): void {
  if (!deviceId) return;

  const cookie = createDeviceCookie(deviceId);
  if (cookie) response.headers.append("Set-Cookie", cookie);
}

/**
 * POST /api/auth/login-intent
 *
 * Pre-flight gate for sign-in attempts (Google popup and email/password).
 * Enforces an app-level limit (5 attempts per IP per minute) on top of
 * Firebase Auth's own built-in abuse protection, then applies the per-account
 * and per-device delay from `lib/loginRisk`.
 *
 * The delay is a wait, never a lock: a customer who mistypes a password waits a
 * second, and the state decays with the window. Nothing here can leave an
 * account blocked, which is what makes it safe to put in front of sign-in.
 *
 * The optional body is `{ email, outcome: "failure" }`. `outcome: "failure"`
 * reports a credential rejection so it weighs more than a plain attempt; it
 * never gates anything, because it arrives after Firebase has already answered.
 *
 * This endpoint intentionally does NO authentication — its only job
 * is to count and throttle anonymous sign-in attempts.
 */
export const POST = withErrorHandler(async (request: Request) => {
  const result = await loginRateLimiter.record(request);

  // A missing shared store or a Redis outage is an infrastructure problem, not
  // an abusive client. Failing closed here took the whole sign-in flow offline
  // whenever the limiter backend was unavailable, so allow the attempt and log
  // it instead. Firebase Auth still applies its own abuse protection.
  if (isRateLimited(result) && result.unavailable) {
    const loginLogger = childLogger({ service: "login-intent" });
    loginLogger.warn(
      "[login-intent] rate-limit store unavailable; allowing sign-in attempt."
    );

    return NextResponse.json(
      { allowed: true, degraded: true },
      { status: 200 }
    );
  }

  if (isRateLimited(result)) {
    const response = NextResponse.json(
      {
        success: false,
        error: "Too many sign-in attempts. Please try again later.",
        code: "RATE_LIMIT_ERROR",
      },
      { status: 429 }
    );
    addRateLimitHeaders(response.headers, result);
    return response;
  }

  const body = await readBody(request);

  // A verified cookie is trusted as the device id; otherwise the server mints
  // one. The id is only a bucketing key, so an unsigned cookie is simply
  // ignored rather than rejected.
  const verifiedDeviceId = verifyDeviceCookie(
    readCookie(request, LOGIN_DEVICE_COOKIE)
  );
  const deviceId = verifiedDeviceId ?? issueDeviceId();
  const newDeviceId = verifiedDeviceId ? null : deviceId;

  if (body.outcome === "failure") {
    await recordLoginFailure({ email: body.email, deviceId });

    const response = NextResponse.json({ recorded: true }, { status: 200 });
    attachDeviceCookie(response, newDeviceId);

    return response;
  }

  const decision = await evaluateLoginRisk({ email: body.email, deviceId });

  if (!decision.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(decision.retryAfterMs / 1000)
    );

    const response = NextResponse.json(
      {
        success: false,
        error: "Too many sign-in attempts. Please wait a moment and try again.",
        code: "LOGIN_DELAYED",
        retryAfter: retryAfterSeconds,
      },
      { status: 429 }
    );
    response.headers.set("Retry-After", String(retryAfterSeconds));
    addRateLimitHeaders(response.headers, result);
    attachDeviceCookie(response, newDeviceId);

    return response;
  }

  await recordLoginAttempt({ email: body.email, deviceId });

  const response = NextResponse.json(
    {
      allowed: true,
      reset: Math.floor(result.reset / 1000),
    },
    { status: 200 }
  );
  addRateLimitHeaders(response.headers, result);
  attachDeviceCookie(response, newDeviceId);

  return response;
});
