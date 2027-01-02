import "server-only";

import { Resend } from "resend";
import { readEnv } from "@/config/env";

import { RESEND_TIMEOUT_MS } from "@/config/constants";
import { allowOutboundEmail } from "@/lib/outboundRateLimit";
import { captureServerError } from "@/lib/errorTracking";
import { createShipINError } from "@/utils/errors";

// Resend is the only mail provider. The nodemailer/SMTP fallback was removed:
// Cloudflare Workers disallow the raw TCP connection an SMTP transport needs,
// and the SMTP vendor was cancelled, so only the Resend API path remains.
let resend: Resend | null = null;
/** Whether the provider has been initialised, with or without a Resend key. */
let initialized = false;
/**
 * Placeholder used by builds and CI, compared exactly: a real key is compared
 * against this string, never searched for it.
 */
const BUILD_PLACEHOLDER = "dummy_for_build";

/**
 * The From header used when a caller does not supply one. Resend requires a
 * verified sender, so a deployment verifies `MAIL_FROM` (or its domain). This
 * default only matters in builds/CI where `MAIL_FROM` is unset.
 */
const DEFAULT_FROM = "ShipIN <support@ship-in.tech>";
let mailFrom: string | undefined;

export interface SendMailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
  /**
   * Extra MIME headers, e.g. `List-Unsubscribe`. Transactional mail needs them
   * so a mail client can offer its own unsubscribe button.
   */
  headers?: Record<string, string>;
}

export async function sendMail({
  to,
  subject,
  html,
  text,
  from,
  headers,
}: SendMailOptions) {
  // Lazy-load env vars on first send (bypasses build-time static analysis).
  if (!initialized) {
    initialized = true;

    const envResendKey = readEnv("RESEND_API_KEY");
    mailFrom = readEnv("MAIL_FROM");

    if (envResendKey && envResendKey !== BUILD_PLACEHOLDER) {
      resend = new Resend(envResendKey);
    }
  }

  if (!resend) {
    // Builds and CI reach here with a placeholder key; a real deployment throws
    // earlier, at startup, because RESEND_API_KEY is required in production.
    throw new Error(
      "Email sending not configured (RESEND_API_KEY required and must not be a placeholder)"
    );
  }

  /*
   * Per-recipient cap, the last gate before the provider: every caller (the
   * notification service, verification resends, the support email route,
   * compliance mail) shares one token bucket per destination address, so no
   * code path can point a burst at one inbox. A refusal throws rather than
   * dropping silently — the caller has to know the mail did not go out.
   */
  if (!(await allowOutboundEmail(to))) {
    throw createShipINError(
      "Too many emails to this recipient; try again later.",
      "OUTBOUND_RATE_LIMITED",
      429
    );
  }

  const fromAddress = from ?? mailFrom ?? DEFAULT_FROM;

  try {
    const { data, error } = await resend.emails.send(
      {
        from: fromAddress,
        to,
        subject,
        html,
        text,
        ...(headers ? { headers } : {}),
      },
      /*
       * The PayPal webhook awaits this send inside a two-minute claim lease.
       * Aborting the request, not just the await, also means a send cannot
       * land after we have given up.
       */
      { signal: AbortSignal.timeout(RESEND_TIMEOUT_MS) }
    );

    if (error) {
      throw new Error(`Resend error: ${error.message ?? "unknown"}`);
    }

    return { id: data?.id, provider: "resend" };
  } catch (resendError) {
    // Tracked, not just logged: mail the app meant to send did not go out, and
    // the error watch thresholds on exactly this count.
    void captureServerError(resendError, {
      category: "notification-outbox",
      severity: "error",
      code: "EMAIL_PROVIDER_FAILURE",
      context: {
        provider: "resend",
        to: to.replace(/(.{2}).*(@.*)/, "$1…$2"),
      },
    });
    throw resendError;
  }
}
