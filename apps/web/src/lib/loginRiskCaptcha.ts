import "server-only";

/**
 * Phase 2 of the login risk gate: a reCAPTCHA Enterprise assessment offered to
 * clients the delay gate has held back.
 *
 * Phase 1 (`lib/loginRisk.ts`) returns a delay, never a lock. Phase 2 gives a
 * delayed client a way to prove a real browser is behind the attempt without
 * waiting out the whole window: an invisible, score-based Enterprise
 * assessment bound to the `login_intent` action. A passing assessment waives
 * the remaining delay once; a failing or missing one leaves the wait in place.
 *
 * Deliberate boundaries:
 *
 *  - The assessment is verified over the Enterprise REST API with `fetch`, not
 *    the `@google-cloud/recaptcha-enterprise` SDK — one less dependency for a
 *    single HTTPS call the repo already knows how to make.
 *  - The gate is active only when `RECAPTCHA_ENTERPRISE_API_KEY` is set. An
 *    unconfigured deployment keeps the pure Phase 1 behaviour; the variable's
 *    absence is a decision, not an incident.
 *  - Everything here fails toward "no waiver". An assessment endpoint outage
 *    never opens the gate; the client can still wait out the delay itself,
 *    which decays — so an outage cannot lock anyone either.
 */

import { serverEnv, clientEnv } from "@/config/env";

import { fetchWithTimeout } from "./http";

const ASSESSMENTS_URL =
  "https://recaptchaenterprise.googleapis.com/v1/projects";

/** The action every token this gate accepts must be bound to. */
export const LOGIN_CAPTCHA_ACTION = "login_intent";

/** Below this, the assessment does not waive the delay. */
export const LOGIN_CAPTCHA_DEFAULT_MIN_SCORE = 0.5;

const ASSESSMENT_TIMEOUT_MS = 5_000;

/** Server-side key for the assessments API; absence keeps Phase 2 off. */
export function loginCaptchaApiKey(): string | null {
  const key = process.env.RECAPTCHA_ENTERPRISE_API_KEY?.trim();
  return key ? key : null;
}

function captchaProjectId(): string | null {
  const id = serverEnv.FIREBASE_ADMIN_PROJECT_ID?.trim();
  return id ? id : null;
}

function captchaSiteKey(): string | null {
  // The App Check site key IS a reCAPTCHA Enterprise key (Firebase registers
  // the same key with both), so the client bundle's public copy is the right
  // one to assess against.
  const key = clientEnv.NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY?.trim();
  return key ? key : null;
}

/** True when the deployment carries everything Phase 2 needs. */
export function isLoginCaptchaConfigured(): boolean {
  return (
    loginCaptchaApiKey() !== null &&
    captchaProjectId() !== null &&
    captchaSiteKey() !== null
  );
}

/** Minimum score that counts as human; clamp the operator's override to 0..1. */
export function loginCaptchaMinScore(): number {
  const raw = Number(process.env.LOGIN_CAPTCHA_MIN_SCORE);

  if (!Number.isFinite(raw)) return LOGIN_CAPTCHA_DEFAULT_MIN_SCORE;

  return Math.min(1, Math.max(0, raw));
}

export interface CaptchaVerdict {
  /** True only when the token was valid, correctly bound, and scored high enough. */
  passed: boolean;
  score: number | null;
  /** Why it failed, for the log; never sent to the client. */
  reason?:
    | "not-configured"
    | "invalid-token"
    | "action-mismatch"
    | "low-score"
    | "assessment-unavailable";
}

interface AssessmentResponse {
  tokenProperties?: {
    valid?: boolean;
    action?: string;
    invalidReason?: string;
  };
  riskAnalysis?: {
    score?: number;
  };
}

export interface AssessOptions {
  /** Injectable so tests drive the endpoint without a network. */
  transport?: typeof fetchWithTimeout;
}

export async function assessLoginCaptcha(
  token: string,
  options: AssessOptions = {}
): Promise<CaptchaVerdict> {
  const apiKey = loginCaptchaApiKey();
  const projectId = captchaProjectId();
  const siteKey = captchaSiteKey();

  if (!apiKey || !projectId || !siteKey) {
    return { passed: false, score: null, reason: "not-configured" };
  }

  const transport = options.transport ?? fetchWithTimeout;

  try {
    const response = await transport(
      `${ASSESSMENTS_URL}/${encodeURIComponent(projectId)}/assessments?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: {
            token,
            siteKey,
            expectedAction: LOGIN_CAPTCHA_ACTION,
          },
        }),
      },
      ASSESSMENT_TIMEOUT_MS
    );

    if (!response.ok) {
      return { passed: false, score: null, reason: "assessment-unavailable" };
    }

    const body = (await response.json()) as AssessmentResponse;
    const valid = body.tokenProperties?.valid === true;
    const action = body.tokenProperties?.action;
    const score =
      typeof body.riskAnalysis?.score === "number" &&
      Number.isFinite(body.riskAnalysis.score)
        ? body.riskAnalysis.score
        : null;

    if (!valid) return { passed: false, score, reason: "invalid-token" };
    if (action !== LOGIN_CAPTCHA_ACTION) {
      return { passed: false, score, reason: "action-mismatch" };
    }
    if (score === null || score < loginCaptchaMinScore()) {
      return { passed: false, score, reason: "low-score" };
    }

    return { passed: true, score };
  } catch {
    // Fail toward "no waiver": the client keeps waiting out the delay, which
    // decays on its own. Never open the gate because the checker is down.
    return { passed: false, score: null, reason: "assessment-unavailable" };
  }
}
