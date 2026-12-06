import { serverEnv } from "@/config/env";
import { createShipINError } from "@/utils/errors";
import { fetchWithTimeout } from "@/lib/http";
import { allowOutboundWhatsApp } from "@/lib/outboundRateLimit";
import { captureServerError } from "@/lib/errorTracking";
import { childLogger } from "./logger";

const whatsappLog = childLogger({ service: "whatsapp" });

/**
 * Status channel WhatsApp untuk /api/health.
 *
 * WhatsApp itu channel opt-in per customer (default preferences.channels.whatsapp
 * = false), jadi tidak dikonfigurasi bukan kondisi degraded — tapi operator harus
 * bisa LIHAT kalau channel yang mereka janjikan ke customer sebenarnya mati,
 * karena kegagalan send-time ditelan oleh notification service.
 */
export function getWhatsAppStatus() {
  const accessToken = serverEnv.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = serverEnv.WHATSAPP_PHONE_NUMBER_ID;
  const missing = [
    ...(accessToken ? [] : ["WHATSAPP_ACCESS_TOKEN"]),
    ...(phoneNumberId ? [] : ["WHATSAPP_PHONE_NUMBER_ID"]),
  ];
  return { configured: missing.length === 0, missing };
}

/** One call plus two retries: enough to ride out a Graph API blip. */
const WHATSAPP_MAX_ATTEMPTS = 3;
const WHATSAPP_RETRY_DELAY_MS = 250;

/** 408, 429 and 5xx are worth another attempt; other 4xx are not. */
function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function sleep(ms: number): Promise<void> {
  return ms > 0
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();
}

interface SendWhatsAppTemplateParams {
  to: string;
  templateName: string;
  languageCode?: string;
  components?: Array<{
    type: string;
    parameters?: Array<{
      type: string;
      text?: string;
    }>;
  }>;
}

export async function sendWhatsAppTemplate({
  to,
  templateName,
  languageCode = "en_US",
  components = [],
}: SendWhatsAppTemplateParams) {
  const accessToken = serverEnv.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = serverEnv.WHATSAPP_PHONE_NUMBER_ID;
  const apiVersion = serverEnv.WHATSAPP_API_VERSION;

  if (!accessToken) {
    throw createShipINError(
      "WHATSAPP_ACCESS_TOKEN is not configured.",
      "CONFIG_ERROR",
      500
    );
  }

  if (!phoneNumberId) {
    throw createShipINError(
      "WHATSAPP_PHONE_NUMBER_ID is not configured.",
      "CONFIG_ERROR",
      500
    );
  }

  // WhatsApp expects digits only.
  // Example:
  // +91 98765 43210 -> 919876543210
  const recipient = to.replace(/\D/g, "");

  if (!recipient) {
    throw createShipINError(
      "A valid WhatsApp recipient number is required.",
      "VALIDATION_ERROR",
      400
    );
  }

  /*
   * Per-recipient cap, the last gate before the Graph API: one token bucket
   * per phone number shared by every caller, so no code path can point a
   * burst at one handset (Meta quality ratings punish exactly that). A
   * refusal throws rather than dropping silently.
   */
  if (!(await allowOutboundWhatsApp(recipient))) {
    throw createShipINError(
      "Too many messages to this recipient; try again later.",
      "OUTBOUND_RATE_LIMITED",
      429
    );
  }

  const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;
  const init: RequestInit = {
    method: "POST",

    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },

    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: recipient,

      type: "template",

      template: {
        name: templateName,

        language: {
          code: languageCode,
        },

        ...(components.length > 0 ? { components } : {}),
      },
    }),
  };

  // A momentary Graph API outage would otherwise drop the notification for
  // good, so transient failures are retried with the same backoff the carrier
  // sync uses. Retrying a send whose connection dropped can repeat a message
  // Meta already queued; a duplicate notification is the cheaper mistake.
  let lastStatus: number | undefined;
  let lastMessage: string | undefined;

  for (let attempt = 0; attempt < WHATSAPP_MAX_ATTEMPTS; attempt += 1) {
    if (attempt > 0) {
      await sleep(WHATSAPP_RETRY_DELAY_MS * 2 ** (attempt - 1));
    }

    let response: Response;
    try {
      response = await fetchWithTimeout(url, init);
    } catch (error) {
      lastStatus = undefined;
      lastMessage = error instanceof Error ? error.message : undefined;
      continue;
    }

    const data = (await response.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;

    if (response.ok) {
      return data;
    }

    lastStatus = response.status;
    lastMessage = data?.error?.message;

    if (!isRetryableStatus(response.status)) {
      break;
    }

    whatsappLog.warn("WhatsApp API transient failure, retrying", {
      status: response.status,
      attempt: attempt + 1,
      maxAttempts: WHATSAPP_MAX_ATTEMPTS,
    });
  }

  whatsappLog.error("WhatsApp API error", {
    status: lastStatus,
    message: lastMessage,
  });

  /*
   * Tracked, not just logged, and only for provider-side failures: a 5xx or a
   * dropped connection is WhatsApp being unable to take the message, while a
   * 4xx is a rejected template or recipient — a caller problem the retry
   * cannot fix, which must not feed the outage threshold (backlog item 2:
   * "alert on any 5xx from the provider").
   */
  if (lastStatus === undefined || lastStatus >= 500) {
    void captureServerError(
      new Error(lastMessage || "WhatsApp API request failed."),
      {
        category: "notification-outbox",
        severity: "error",
        code: "WHATSAPP_PROVIDER_FAILURE",
        context: { status: lastStatus ?? "network" },
      }
    );
  }

  throw createShipINError(
    lastMessage || "Failed to send WhatsApp message.",
    "EXTERNAL_SERVICE_ERROR",
    502
  );
}
