/**
 * The production configuration check, in a module a plain Node process can load.
 *
 * Split out of `index.ts` on purpose: that module builds `clientEnv` at load
 * time, and its `validateClientEnv` throws outside a build phase when a
 * `NEXT_PUBLIC_*` variable is absent. A container does not need those at
 * runtime — Next inlines them at build — so a preflight that imported
 * `index.ts` would abort with a misleading `NEXT_PUBLIC_…` error instead of
 * validating, which is exactly the failure it exists to prevent.
 *
 * This file imports nothing. `src/config/env/entrypoint.test.ts` walks the
 * scripts that load it under `--experimental-strip-types` and fails if anything
 * in that chain becomes an `@/` alias or a package import.
 */

/** Server-only vars that MUST be present at runtime. */
export const REQUIRED_SERVER_ENV: ReadonlySet<string> = new Set([
  "FIREBASE_ADMIN_PROJECT_ID",
  "FIREBASE_ADMIN_CLIENT_EMAIL",
  "FIREBASE_ADMIN_PRIVATE_KEY",
  "PAYPAL_CLIENT_ID",
  "PAYPAL_CLIENT_SECRET",
  "SMTP_EMAIL",
  "SMTP_PASSWORD",
  "RESEND_API_KEY",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
  "APP_URL",
  // Admin MFA sessions cannot be signed without it. Moving to REQUIRED so
  // a missing secret fails at startup (build/start-preflight) instead of
  // 500-ing on the first admin request.
  "MFA_SESSION_SECRET",
]);

/**
 * Server-only vars that are REQUIRED in production but optional in dev/test.
 * In production, missing these will throw at startup.
 */
export const PRODUCTION_REQUIRED_SERVER_ENV: ReadonlySet<string> = new Set([
  "PAYPAL_WEBHOOK_ID",
]);

/**
 * Shared rate-limit store credentials: required in production, because
 * without them every instance limits on its own and the proxy fails open — a
 * misconfigured deploy would serve traffic with abuse protection off.
 *
 * Only the local/CI E2E suite (a production build against a throwaway
 * database) may opt out, via {@link RATE_LIMIT_STORE_OPTIONAL_ENV}.
 */
/**
 * Note for `envExample.test.ts`: it reads these three declarations out of this
 * file by name, so keep them here and keep the literal names quoted. A required
 * variable the template omits is a deploy that fails at boot with no clue where
 * the value comes from, and that test is the only thing that catches it.
 */
export const RATE_LIMIT_STORE_SERVER_ENV = [
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
] as const;

/** Set to exactly \"1\" to allow booting production with no rate-limit store (E2E only). */
export const RATE_LIMIT_STORE_OPTIONAL_ENV = "RATE_LIMIT_STORE_OPTIONAL";

/** Set to exactly \"1\" to allow http://localhost for APP_URL/NEXT_PUBLIC_APP_URL (E2E only). */
export const APP_URL_E2E_OPTIONAL_ENV = "APP_URL_E2E_OPTIONAL";

/**
 * Emulator redirect variables. A real deployment with one of these set reads
 * and writes a throwaway emulator instead of Firestore: auth flows would
 * "work" in smoke tests while production data goes untouched. The startup
 * check refuses to boot in that state; the local E2E suite, which runs a
 * production build against emulators on purpose, opts out with
 * {@link EMULATOR_GUARD_OPTIONAL_ENV}.
 */
export const PRODUCTION_FORBIDDEN_ENV = [
  "FIRESTORE_EMULATOR_HOST",
  "FIREBASE_AUTH_EMULATOR_HOST",
  "FIREBASE_EMULATOR_HUB",
  "NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST",
  "NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST",
] as const;

/** Set to exactly \"1\" to allow emulator variables in production (E2E only). */
export const EMULATOR_GUARD_OPTIONAL_ENV = "EMULATOR_GUARD_OPTIONAL";

/** Returns true when the emulator guard is disabled (E2E only). */
export function isEmulatorGuardOptional(): boolean {
  return process.env[EMULATOR_GUARD_OPTIONAL_ENV] === "1";
}

/** Refuse to boot production with an emulator redirect in the environment. */
function assertNoEmulators(): void {
  if (isEmulatorGuardOptional()) return;
  const set = PRODUCTION_FORBIDDEN_ENV.filter((key) => process.env[key]);
  if (set.length > 0) {
    throw new Error(
      `[ShipIN] FATAL: ${set.join(", ")} set in production - the server would read and write a ` +
        `throwaway emulator instead of live Firestore. Remove them from the deployment ` +
        `environment, or set ${EMULATOR_GUARD_OPTIONAL_ENV}=1 for the E2E suite only.`
    );
  }
}

/** Any other value, including \"true\", keeps the store required. */
export function isRateLimitStoreOptional(): boolean {
  return process.env[RATE_LIMIT_STORE_OPTIONAL_ENV] === "1";
}

/** Returns true when the APP_URL loopback exemption is active (E2E only). */
export function isAppUrlE2eOptional(): boolean {
  return process.env[APP_URL_E2E_OPTIONAL_ENV] === "1";
}

/**
 * Webhooks that can page a human, in the order one is preferred.
 *
 * At least one must be set in production. Without one an outage is silent: an
 * exhausted reCAPTCHA quota rejects every API call while /api/health still answers
 * 200 with `degraded` buried in the body, and payment drift or a failed MFA
 * revocation store reach nobody at all. A deployment that cannot tell anyone it is
 * broken needs a monitor watching a JSON field nobody reads.
 */
export const ALERT_WEBHOOK_SERVER_ENV = [
  "APP_CHECK_ALERT_WEBHOOK_URL",
  "ERROR_ALERT_WEBHOOK_URL",
  "ALERT_WEBHOOK_URL",
  "BREACH_ALERT_WEBHOOK_URL",
] as const;

/** Set to exactly "1" to allow production boot with no alert webhook (E2E only). */
export const ALERT_WEBHOOK_OPTIONAL_ENV = "ALERT_WEBHOOK_OPTIONAL";

/** Returns true when the alert-webhook requirement is waived (E2E only). */
export function isAlertWebhookOptional(): boolean {
  return process.env[ALERT_WEBHOOK_OPTIONAL_ENV] === "1";
}

/** True when at least one operator channel is configured. */
export function hasAlertWebhook(): boolean {
  return (ALERT_WEBHOOK_SERVER_ENV as readonly string[]).some((key) =>
    Boolean(process.env[key]?.trim())
  );
}

/**
 * The two origins this deployment declares for itself, and they get the same
 * rule. APP_URL builds verification and password-reset links; NEXT_PUBLIC_APP_URL is
 * its browser-visible copy and is folded into the CORS allowlist in
 * `lib/cors.ts` alongside it, so checking only one would leave the other able to
 * make a cleartext origin authoritative.
 *
 * Both fail in confusing ways when they are not an absolute URL (\"foo\" parses
 * as a relative path and later throws when a link is built), so check
 * the shape while the error can still name the variable.
 *
 * It must also be https://, because it is the origin the app TRUSTS rather than
 * merely a link prefix: the CORS
 * allowlist is built from it. A cleartext origin in a real deployment would let
 * anyone on the path serve pages at that origin and pass every origin check that
 * depends on this value.
 *
 * Loopback may keep http only under the E2E opt-out. It is unreachable from a
 * network and the browser treats it as a secure context anyway,
 * and `scripts/e2e-local.mjs` boots a production build on
 * http://localhost:3000, as does the compose stack — both already set
 * {@link RATE_LIMIT_STORE_OPTIONAL_ENV}. Without that flag a real deployment
 * could boot claiming http://localhost as the origin it trusts, which is
 * exactly the cleartext origin rule this check exists to enforce.
 */
const TRUSTED_ORIGIN_ENV = ["APP_URL", "NEXT_PUBLIC_APP_URL"] as const;

function assertAppUrlShape(): void {
  for (const key of TRUSTED_ORIGIN_ENV) assertTrustedOrigin(key);
}

/** Options for {@link validateProductionRequiredEnv}. */
export interface ValidateProductionEnvOptions {
  /**
   * The origin the app declares as canonical (`SITE_URL_FALLBACK`).
   *
   * Passed in by `scripts/check-production-env.ts`, which can read the constant
   * from the source tree. It cannot be imported here: this module has to stay
   * loadable by plain Node without the app's aliases (see the file header), and
   * a container at runtime has no source tree to read.
   */
  canonicalOrigin?: string;
}

/**
 * Each declared origin must be the app's canonical one.
 *
 * Comparing the two variables only with each other lets a half-finished move
 * pass: both set to the old host agrees with itself. The canonical URL is the
 * single committed answer, so a deploy that still names a retired host fails
 * here instead of emailing reset links to it for a week.
 *
 * Loopback is exempt: the E2E suite boots a production build on localhost with
 * `APP_URL_E2E_OPTIONAL=1`, and localhost is never a deployed origin.
 */
function assertAppUrlsAreCanonical(canonicalOrigin?: string): void {
  if (!canonicalOrigin) return;

  let canonical: string;
  try {
    canonical = new URL(canonicalOrigin).origin;
  } catch {
    return;
  }

  for (const key of TRUSTED_ORIGIN_ENV) {
    const raw = process.env[key]?.trim();
    if (!raw) continue;

    let parsed: URL | null = null;
    try {
      parsed = new URL(raw);
    } catch {
      // Not a URL: the shape check above names that failure.
      continue;
    }

    if (isLoopbackHostname(parsed.hostname)) continue;
    if (parsed.origin === canonical) continue;

    throw new Error(
      `[ShipIN] FATAL: ${key} points at ${parsed.origin}, but the app's canonical URL is ${canonical}. ` +
        `A deploy in this state builds emailed links and trusts an origin for a host the app does not serve. ` +
        `Fix the variable, or update SITE_URL_FALLBACK in packages/config/src/site.ts if the app really has moved.`
    );
  }
}

/**
 * The two declarations must name the same origin when both are set.
 *
 * `APP_URL` builds the password-reset and verification links that leave the
 * server; `NEXT_PUBLIC_APP_URL` is the origin the browser is told about and the
 * one the CORS allowlist is folded from. A release that carries an old value in
 * one and the new host in the other boots cleanly, passes every presence check,
 * and then emails links to a host the app does not trust — which is how a
 * half-finished domain move reaches users as a broken reset link instead of a
 * failed deploy. Each variable is checked correctly on its own, so only a
 * comparison catches it.
 *
 * Absence is not this check's business: a runtime container has no
 * `NEXT_PUBLIC_*` values (Next inlines them at build), so a missing one must
 * skip the comparison rather than fail it. Paths and trailing slashes are
 * dropped: `https://host/` and `https://host` are the same origin.
 */
function assertAppUrlsAgree(): void {
  const server = originOf(process.env.APP_URL);
  const client = originOf(process.env.NEXT_PUBLIC_APP_URL);

  if (!server || !client || server === client) return;

  throw new Error(
    `[ShipIN] FATAL: APP_URL and NEXT_PUBLIC_APP_URL name different origins ("${server}" and "${client}"). ` +
      `APP_URL builds password-reset and verification links; NEXT_PUBLIC_APP_URL is the origin the browser is ` +
      `told about and the CORS allowlist trusts. Point both at the same host, or links sent to users go to a ` +
      `host the app does not trust.`
  );
}

/** The origin of a URL string, or null when it is absent or unparseable. */
function originOf(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

function assertTrustedOrigin(key: (typeof TRUSTED_ORIGIN_ENV)[number]): void {
  const raw = process.env[key]?.trim();

  // Absence is reported by the missing-variable check, with its own message
  // (APP_URL), or by the client-env check (NEXT_PUBLIC_APP_URL).
  if (!raw) return;

  let parsed: URL | null = null;
  try {
    parsed = new URL(raw);
  } catch {
    parsed = null;
  }

  if (
    !parsed ||
    (parsed.protocol !== "http:" && parsed.protocol !== "https:")
  ) {
    throw new Error(
      `[ShipIN] FATAL: ${key} must be an absolute http(s) URL (for example https://shipin.app); got "${raw}".`
    );
  }

  if (parsed.protocol === "https:") return;

  if (!isLoopbackHostname(parsed.hostname)) {
    throw new Error(
      `[ShipIN] FATAL: ${key} must use https:// in production; got "${raw}". ` +
        `It is the origin the CORS allowlist and every emailed link trust, so http:// would make a cleartext origin authoritative. ` +
        `Only loopback (http://localhost) may stay http, and only for the E2E suite.`
    );
  }

  // Loopback over http is the local E2E build and the compose stack, both of
  // which already set the E2E opt-out. Without it this is a deployment
  // claiming a cleartext origin, which is the failure the https rule above
  // exists to prevent — loopback is not an exemption from that, only a value
  // the E2E suite is allowed to use.
  if (!isAppUrlE2eOptional()) {
    throw new Error(
      `[ShipIN] FATAL: ${key} may use http:// only on loopback with the E2E opt-out; got "${raw}". ` +
        `A deployment must serve https://, because it is the origin the CORS allowlist and every emailed link trust. ` +
        `Set ${APP_URL_E2E_OPTIONAL_ENV}=1 only for the local E2E suite.`
    );
  }
}

/** Hosts that never leave the machine, so cleartext cannot be intercepted. */
function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();

  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]"
  );
}

/**
 * Endpoints that receive ShipIN's own credentials or incident data, so they must
 * never be configured over cleartext. All are optional — the callers fall back
 * to an https default or log a missing webhook — but a value that IS set has to
 * be https://:
 *
 *  - PAYPAL_API_URL carries the client id and secret in a Basic auth header.
 *  - INDIA_POST_TRACKING_URL carries the India Post client credentials.
 *  - BREACH_ALERT_WEBHOOK_URL is itself the secret (anyone who holds it can post
 *    to the channel), and the alert body carries the breach description, its
 *    severity, its id and the number of affected users. http:// would expose
 *    both the capability and the incident report.
 */
const HTTPS_CREDENTIAL_ENDPOINT_ENV = [
  "PAYPAL_API_URL",
  "INDIA_POST_TRACKING_URL",
  "BREACH_ALERT_WEBHOOK_URL",
] as const;

function assertHttpsCredentialEndpoints(): void {
  for (const key of HTTPS_CREDENTIAL_ENDPOINT_ENV) {
    const raw = process.env[key]?.trim();

    // Absence is not this check's business: the default is https.
    if (!raw) continue;

    let parsed: URL | null = null;
    try {
      parsed = new URL(raw);
    } catch {
      parsed = null;
    }

    if (!parsed || parsed.protocol !== "https:") {
      throw new Error(
        `[ShipIN] FATAL: ${key} must be an absolute https:// URL; got "${raw}". ` +
          `ShipIN credentials or incident data are sent to this host, so http:// would expose them in transit.`
      );
    }
  }
}

/**
 * Validates that all APP_ALLOWED_ORIGINS entries are valid absolute URLs.
 * In production, each entry must be https:// unless it is a loopback origin
 * with the E2E opt-out (APP_ALLOWED_ORIGINS_E2E_OPTIONAL=1).
 */
export function assertAppAllowedOrigins(): void {
  const raw = process.env["APP_ALLOWED_ORIGINS"]?.trim();

  if (!raw) return;

  const origins = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  for (const origin of origins) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(origin);
    } catch {
      parsed = null;
    }

    if (!parsed) {
      throw new Error(
        `[ShipIN] FATAL: APP_ALLOWED_ORIGINS entry "${origin}" is not a valid URL.`
      );
    }

    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error(
        `[ShipIN] FATAL: APP_ALLOWED_ORIGINS entry "${origin}" must use https:// or http://; got "${origin}".`
      );
    }

    if (parsed.protocol === "http:") {
      // Allow http://localhost only with the E2E opt-out flag
      const hostname = parsed.hostname.toLowerCase();
      if (!/^localhost$/.test(hostname) && !hostname.endsWith(".localhost")) {
        if (!isAppAllowedOriginsE2eOptional()) {
          throw new Error(
            `[ShipIN] FATAL: APP_ALLOWED_ORIGINS entry "${origin}" may use http:// only on loopback with the E2E opt-out; got "${origin}". ` +
              `A production deployment must use https://, because it is the origin the CORS allowlist trusts. ` +
              `Set ${APP_ALLOWED_ORIGINS_E2E_OPTIONAL_ENV}=1 only for the local E2E suite.`
          );
        }
      }
    }
  }
}

/**
 * Set to exactly \"1\" to allow cleartext origins in APP_ALLOWED_ORIGINS for loopback only in the E2E suite.
 */
export const APP_ALLOWED_ORIGINS_E2E_OPTIONAL_ENV =
  "APP_ALLOWED_ORIGINS_E2E_OPTIONAL";

/** Returns true when the APP_ALLOWED_ORIGINS loopback exemption is active (E2E only). */
export function isAppAllowedOriginsE2eOptional(): boolean {
  return process.env[APP_ALLOWED_ORIGINS_E2E_OPTIONAL_ENV] === "1";
}

export function validateProductionRequiredEnv(
  options: ValidateProductionEnvOptions = {}
): void {
  if (process.env.NODE_ENV !== "production") return;

  assertAppUrlShape();
  assertAppUrlsAreCanonical(options.canonicalOrigin);
  assertAppUrlsAgree();
  assertAppAllowedOrigins();
  assertHttpsCredentialEndpoints();
  assertNoEmulators();

  const required: string[] = [
    ...REQUIRED_SERVER_ENV,
    ...PRODUCTION_REQUIRED_SERVER_ENV,
  ];

  if (!isRateLimitStoreOptional()) {
    required.push(...RATE_LIMIT_STORE_SERVER_ENV);
  }

  /*
   * An alert channel is required, but it is a group rather than a list: any one
   * of four variables satisfies it, so it cannot join `required` above.
   */
  if (!isAlertWebhookOptional() && !hasAlertWebhook()) {
    throw new Error(
      `[ShipIN] FATAL: No alert webhook is configured. Set one of ${ALERT_WEBHOOK_SERVER_ENV.join(
        ", "
      )}. Without it an App Check quota outage, payment drift or a failed MFA revocation store is silent: ` +
        "/api/health reports `degraded` in a body no monitor reads. " +
        `Set ${ALERT_WEBHOOK_OPTIONAL_ENV}=1 only for the E2E suite.`
    );
  }

  const missing = required.filter((key) => !process.env[key]);

  if (missing.length > 0) {
    const optOutHint = missing.some((key) =>
      (RATE_LIMIT_STORE_SERVER_ENV as readonly string[]).includes(key)
    )
      ? ` Rate limiting would be per-instance and fail open; set both, or set ${RATE_LIMIT_STORE_OPTIONAL_ENV}=1 for the E2E suite only.`
      : "";

    throw new Error(
      `[ShipIN] FATAL: Missing required production environment variables: ${missing.join(", ")}. ` +
        `These must be set for production deployment.${optOutHint}`
    );
  }

  // Presence is not enough for the MFA session secret: getSigningKey() also
  // refuses anything shorter than 32 characters. Without this check a short
  // secret booted fine and the first admin MFA step 500-ed instead.
  const mfaSecret = process.env.MFA_SESSION_SECRET ?? "";
  if (mfaSecret.length < 32) {
    throw new Error(
      `[ShipIN] FATAL: MFA_SESSION_SECRET must be at least 32 characters (got ${mfaSecret.length}). ` +
        "Admin MFA sessions cannot be signed with a shorter secret."
    );
  }
}
