/**
 * Shared outbound HTTP helpers — SERVER ONLY.
 *
 * Centralizes the fetch-with-timeout pattern that was previously
 * duplicated in paypal.ts and whatsapp.ts. Timeouts come from
 * @/config/constants so they can be tuned in one place.
 */

import { HTTP_TIMEOUT_MS } from "@/config/constants";

/**
 * Hosts that are never a legitimate outbound destination.
 *
 * Every URL this module fetches comes from configuration (PayPal, WhatsApp,
 * the carrier feed, the breach-notification endpoint), so today none of them
 * can be attacker-chosen. This guard exists for the day one of them becomes
 * user-influenced - a carrier URL from a settings screen, a webhook supplied by
 * a merchant - because the failure it prevents is not a wrong answer, it is a
 * request from inside the deployment to the cloud metadata service.
 */
const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
]);

/** Link-local / loopback / private / CGNAT ranges, as literal prefixes. */
const BLOCKED_IPV4 = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./, // link-local, includes 169.254.169.254 (instance metadata)
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // 100.64.0.0/10 CGNAT
  /^0\./,
];

/** A strict dotted quad: four decimal octets, no fewer, no more. */
const IPV4_DOTTED_QUAD = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Reduce a hostname to the address class the checks below can judge.
 *
 * URL parsers and resolvers accept encodings the string checks cannot see:
 * `::ffff:127.0.0.1` is loopback through IPv4-mapped IPv6, `2130706433` and
 * `0x7f000001` are integer encodings of 127.0.0.1, and `127.1` is a short
 * form resolvers expand to 127.0.0.1. Every such form is normalised to a
 * value the IPv4 rules match, or to a marker (`noncanonical`) that fails
 * closed — a hostname this function cannot classify is never worth the
 * benefit of the doubt, because the only URLs that reach here legitimately
 * are plain domain names from configuration.
 */
function classifyHostname(hostname: string): string {
  // IPv4-mapped IPv6 carries the IPv4 address in its tail; judge that.
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(hostname);
  if (mapped) return mapped[1];

  // Any other IPv6 literal: the legitimate destinations are all domain
  // names, so refuse every one rather than try to classify global vs
  // private scopes (ULA fc00::/7, link-local fe80::/10, NAT64, ...).
  if (hostname.includes(":")) return "noncanonical";

  // Integer encodings of an IPv4 address.
  if (/^\d+$/.test(hostname)) return "noncanonical";
  if (/^0[xX][0-9a-fA-F]+$/.test(hostname)) return "noncanonical";

  // Digits-and-dots that is not a strict quad: a short form (127.1) or an
  // over-long one (1.2.3.4.5). Resolvers interpret these; the rules below
  // cannot.
  if (/^\d+(?:\.\d+)*$/.test(hostname) && !IPV4_DOTTED_QUAD.test(hostname)) {
    return "noncanonical";
  }

  return hostname;
}

/**
 * Refuse an outbound URL that could reach the deployment itself.
 *
 * Throws rather than returning a flag: a caller that forgets to check a
 * boolean would send the request anyway, and this guard is only useful if the
 * request cannot happen.
 */
export function assertOutboundUrl(url: string): URL {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Outbound request has an invalid URL: ${url.slice(0, 80)}`);
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const isLoopbackLiteral =
    hostname === "::1" || hostname === "0:0:0:0:0:0:0:1";

  /*
   * A developer pointing the carrier feed at a local stub is the one case where
   * a loopback URL is legitimate. It is allowed only outside production: in a
   * deployment, loopback means the metadata service and nothing else.
   */
  const isLocalDev =
    process.env.NODE_ENV !== "production" &&
    (hostname === "localhost" || hostname === "127.0.0.1");

  if (isLocalDev) return parsed;

  const classified = classifyHostname(hostname);

  if (
    classified === "noncanonical" ||
    BLOCKED_HOSTNAMES.has(classified) ||
    isLoopbackLiteral
  ) {
    throw new Error(`Outbound request refused: ${hostname} is not routed`);
  }

  if (BLOCKED_IPV4.some((pattern) => pattern.test(classified))) {
    throw new Error(
      `Outbound request refused: ${hostname} is a private or link-local address`
    );
  }

  // Plain HTTP is refused everywhere except a local development server, which
  // is how the carrier stub and local PayPal mocks are addressed.
  if (parsed.protocol !== "https:") {
    throw new Error(
      `Outbound request refused: ${parsed.protocol} is not allowed (https only)`
    );
  }

  return parsed;
}

/**
 * Fetch a URL with an abort timeout.
 *
 * @param url       - Destination URL.
 * @param options   - Standard RequestInit options.
 * @param timeoutMs - Optional per-call timeout override (defaults to HTTP_TIMEOUT_MS).
 */
export function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = HTTP_TIMEOUT_MS
): Promise<Response> {
  assertOutboundUrl(url);

  return fetchWithAbortTimeout(url, options, timeoutMs);
}

/**
 * The timeout half both helpers share, so the two cannot drift.
 *
 * The timeout is the only cancellation: a `signal` in `options` is replaced.
 */
function fetchWithAbortTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() =>
    clearTimeout(timeout)
  );
}

/**
 * Fetch an operator-configured alert webhook.
 *
 * The one documented exemption from `assertOutboundUrl`. These URLs come from
 * deployment configuration — a Discord/Slack webhook or a self-hosted relay —
 * never from a request. A relay on a private address, or a plain-http endpoint
 * on an operator's own network, is a legitimate choice, and refusing it here
 * would drop the alert silently, which is the failure mode every caller of this
 * helper exists to avoid.
 *
 * Anything a request can influence belongs in `fetchWithTimeout`, which applies
 * the guard.
 */
export function fetchTrustedWebhook(
  url: string,
  options: RequestInit,
  timeoutMs: number
): Promise<Response> {
  return fetchWithAbortTimeout(url, options, timeoutMs);
}

/**
 * Retry configuration for idempotent operations.
 */
export interface RetryConfig {
  /** Maximum number of retry attempts (default: 3). */
  maxRetries?: number;
  /** Base delay in ms (default: 1000). */
  baseDelayMs?: number;
  /** Maximum delay in ms (default: 10000). */
  maxDelayMs?: number;
  /** Jitter factor (0-1, default: 0.3). */
  jitterFactor?: number;
  /** Predicate to determine if an error is retryable. */
  isRetryable?: (error: unknown) => boolean;
}

/**
 * Default retry configuration for PayPal API calls.
 * Only retries on network errors, timeouts, and 5xx responses.
 */
export const DEFAULT_PAYPAL_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 10000,
  jitterFactor: 0.3,
  isRetryable: (error) => {
    if (error instanceof Response) {
      return error.status >= 500;
    }
    if (error instanceof Error) {
      // Network errors, timeout errors
      return (
        error.name === "TypeError" || // fetch failed (network)
        error.name === "AbortError" || // timeout
        error.message.includes("ECONNREFUSED") ||
        error.message.includes("ETIMEDOUT")
      );
    }
    return false;
  },
};

/**
 * Calculate delay with exponential backoff and jitter.
 */
function calculateDelay(
  attempt: number,
  config: Required<RetryConfig>
): number {
  const exponentialDelay = config.baseDelayMs * 2 ** attempt;
  const cappedDelay = Math.min(exponentialDelay, config.maxDelayMs);
  const jitter = cappedDelay * config.jitterFactor * Math.random();
  return Math.floor(cappedDelay + jitter);
}

/**
 * Fetch with retry logic for idempotent operations.
 *
 * @param url       - Destination URL.
 * @param options   - Standard RequestInit options.
 * @param config    - Retry configuration (defaults to DEFAULT_PAYPAL_RETRY_CONFIG).
 * @returns Response from the successful attempt.
 * @throws The last error if all retries are exhausted.
 */
export async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  config: RetryConfig = {}
): Promise<Response> {
  const mergedConfig: Required<RetryConfig> = {
    maxRetries: config.maxRetries ?? DEFAULT_PAYPAL_RETRY_CONFIG.maxRetries!,
    baseDelayMs: config.baseDelayMs ?? DEFAULT_PAYPAL_RETRY_CONFIG.baseDelayMs!,
    maxDelayMs: config.maxDelayMs ?? DEFAULT_PAYPAL_RETRY_CONFIG.maxDelayMs!,
    jitterFactor:
      config.jitterFactor ?? DEFAULT_PAYPAL_RETRY_CONFIG.jitterFactor!,
    isRetryable: config.isRetryable ?? DEFAULT_PAYPAL_RETRY_CONFIG.isRetryable!,
  };

  let lastError: unknown;

  for (let attempt = 0; attempt <= mergedConfig.maxRetries; attempt++) {
    try {
      const response = await fetchWithTimeout(url, options);

      // If response is not ok but is a retryable status, throw to trigger retry
      if (!response.ok && mergedConfig.isRetryable(response)) {
        throw response;
      }

      return response;
    } catch (error) {
      lastError = error;

      // If this was the last attempt, don't retry
      if (attempt === mergedConfig.maxRetries) {
        break;
      }

      // Check if error is retryable
      if (!mergedConfig.isRetryable(error)) {
        throw error;
      }

      // Wait before retrying
      const delay = calculateDelay(attempt, mergedConfig);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}
