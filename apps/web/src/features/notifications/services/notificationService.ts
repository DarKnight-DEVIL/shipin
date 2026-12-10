import "server-only";

import { childLogger } from "../../../lib/logger";

import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { sendWhatsAppTemplate, getWhatsAppStatus } from "@/lib/whatsapp";
import { isFeatureEnabled } from "@/lib/featureFlags";
import {
  isCircuitAllowing,
  recordCircuitFailure,
  recordCircuitSuccess,
} from "@/lib/circuitBreaker";
import { isKnownWhatsAppTemplate } from "@/features/notifications/templates";
import { allowNotification } from "@/lib/notificationRateLimit";
import { sendMail } from "@/lib/mailer";
import { escapeHtml } from "@/lib/emailTemplates";
import {
  buildUnsubscribeHeaders,
  createUnsubscribeUrl,
} from "@/lib/privacy/unsubscribeToken";

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationPreferences,
  type NotificationCategoryPreferences,
} from "@/types/notificationPreferences";

interface NotificationChannels {
  inApp?: boolean;
  email?: boolean;
  whatsapp?: boolean;
}

type NotificationCategory = keyof NotificationCategoryPreferences;

export type { NotificationCategory };

interface WhatsAppTemplate {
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

/** Also the shape the notification outbox stores and replays. */
export interface SendNotificationParams {
  userId: string;
  requestId: string;

  title: string;
  message: string;
  type: string;

  category: NotificationCategory;

  /*
   * Which channels THIS event supports.
   *
   * The customer's preferences are
   * checked separately.
   */
  channels?: NotificationChannels;

  whatsapp?: WhatsAppTemplate;
}

interface UserData {
  email?: string;
  preferences?: {
    notifications?: Partial<NotificationPreferences>;
  };
}

/**
 * Fetch user document ONCE and extract both preferences and email.
 * The previous implementation performed two separate Firestore reads
 * (one for preferences, one for email), doubling latency.
 */
async function getUserData(userId: string): Promise<UserData | null> {
  try {
    const snapshot = await adminDb.collection("users").doc(userId).get();

    if (!snapshot.exists) {
      return null;
    }
    return snapshot.data() as UserData;
  } catch (error) {
    console.error("Failed to load user data:", error);
    return null;
  }
}

async function resolvePreferences(
  userData: UserData | null
): Promise<NotificationPreferences> {
  const saved = userData?.preferences?.notifications;

  if (!saved) {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }

  /*
   * Merge with defaults so older
   * users continue working if new
   * settings are added later.
   */
  return {
    channels: {
      ...DEFAULT_NOTIFICATION_PREFERENCES.channels,
      ...(saved.channels ?? {}),
    },

    whatsapp: {
      ...DEFAULT_NOTIFICATION_PREFERENCES.whatsapp,
      ...(saved.whatsapp ?? {}),
    },

    categories: {
      ...DEFAULT_NOTIFICATION_PREFERENCES.categories,
      ...(saved.categories ?? {}),
    },
  };
}

export async function sendNotification({
  userId,
  requestId,
  title,
  message,
  type,
  category,

  channels = {
    inApp: true,
    email: false,
    whatsapp: false,
  },

  whatsapp,
}: SendNotificationParams) {
  // Single Firestore read — extracts both preferences and email
  const userData = await getUserData(userId);
  const preferences = await resolvePreferences(userData);
  const userEmail = userData?.email ?? "";

  /*
   * First check whether the customer
   * wants this TYPE of notification.
   */
  if (!preferences.categories[category]) {
    return;
  }

  /*
   * PER-USER RATE LIMIT
   *
   * A tracking sync touching every open parcel can emit hundreds of events for
   * one customer in a minute. Beyond the hourly budget the notification is
   * dropped rather than queued: the events are already visible in the app, and
   * the limit exists to protect the customer from the flood.
   */
  if (!(await allowNotification(userId))) {
    const notificationLogger = childLogger({ service: "notification" });
    notificationLogger.warn(
      `Notification rate limit reached for user ${userId}; dropping "${type}".`
    );
    return;
  }

  /*
   * IN-APP
   *
   * Requires:
   * 1. Event supports in-app
   * 2. Customer enabled in-app
   */
  if (channels.inApp !== false && preferences.channels.inApp) {
    try {
      await adminDb.collection("notifications").add({
        userId,
        requestId,

        title,
        message,
        type,
        category,

        read: false,

        /*
         * A server timestamp, not `new Date()`.
         *
         * The list is ordered on this field, and the process clock is not the
         * authority on when an event happened: two notifications written in the
         * same second by different instances could land in the wrong order, and a
         * skewed instance could file a row in the future. Every other writer of
         * this collection (`createNotification`) already uses the sentinel.
         */
        createdAt: FieldValue.serverTimestamp(),
      });
    } catch (error) {
      console.error("In-app notification failed:", error);
    }
  }

  /*
   * WHATSAPP
   *
   * Requires:
   * 1. Event supports WhatsApp
   * 2. Customer enabled WhatsApp
   * 3. WhatsApp template information
   *    was provided
   */
  if (
    channels.whatsapp === true &&
    preferences.channels.whatsapp &&
    preferences.whatsapp.consentedAt &&
    preferences.whatsapp.phone &&
    whatsapp &&
    // The admin kill switch: an admin who turns the WhatsApp flag off stops
    // the channel everywhere within the flag-cache window, no deploy needed.
    (await isFeatureEnabled("whatsappNotifications"))
  ) {
    const templateName = whatsapp.templateName;

    // Config check SEBELUM attempt: kalau deployment tidak punya kredensial
    // WhatsApp, sendWhatsAppTemplate akan throw CONFIG_ERROR yang ditelan
    // catch di bawah dengan pesan "check Meta approval" — misleading. Skip
    // di sini dengan pesan yang menunjuk masalah yang benar.
    if (!getWhatsAppStatus().configured) {
      const missing = getWhatsAppStatus().missing.join(" + ");
      console.error(
        `WhatsApp notification skipped: ${missing} not configured on this deployment. Customer opted in (${preferences.whatsapp.phone}) but the channel is dead — set the variables or tell the customer email is the only channel.`
      );
    } else if (!isKnownWhatsAppTemplate(templateName)) {
      /*
       * An unregistered name means one of two things: a typo, or a template
       * that was never submitted for Meta approval. Either way Meta rejects
       * the send, so say so plainly instead of letting the notification vanish.
       *
       * Only WhatsApp is skipped: this used to `return`, which also silently
       * dropped the email the customer had asked for.
       */
      console.error(
        `WhatsApp notification skipped: "${templateName}" is not a registered template. Add it to WHATSAPP_TEMPLATES and get it approved in Meta Business Manager before sending.`
      );
    } else if (!(await isCircuitAllowing("whatsapp"))) {
      /*
       * The provider is in an outage the breaker has already tripped on.
       * Failing fast here keeps a notification burst from holding function
       * slots for a full request timeout each; email still goes, and the
       * circuit closes itself on the first successful probe after the
       * cooldown.
       */
      console.error(
        `WhatsApp notification skipped: the provider circuit is open after repeated failures; retrying after the cooldown.`
      );
    } else {
      try {
        await sendWhatsAppTemplate({
          to: preferences.whatsapp.phone,

          templateName,

          languageCode: whatsapp.languageCode ?? "en_US",

          components: whatsapp.components ?? [],
        });
        await recordCircuitSuccess("whatsapp");
      } catch (error) {
        await recordCircuitFailure("whatsapp");
        /*
         * WhatsApp failure must not fail
         * the order/status operation.
         */
        console.error(
          `WhatsApp notification failed for template "${templateName}" (check Meta approval and language code):`,
          error
        );
      }
    }
  }

  /*
   * EMAIL
   *
   * Requires:
   * 1. Event supports email
   * 2. Customer enabled email
   * 3. Customer has an email address
   */
  if (channels.email === true && preferences.channels.email && userEmail) {
    try {
      // Null when the deployment has no signing secret; the email still sends,
      // just without a footer link it could not authenticate.
      const unsubscribeUrl = createUnsubscribeUrl(userId);

      /*
       * Everything interpolated below comes from a caller, and callers pass
       * request titles, carrier names and support subjects. `emailTemplates.ts`
       * escapes its own interpolations; this block built its HTML by hand and
       * did not, so one user-controlled string later would inject markup into
       * a customer's inbox. Same helper, one implementation.
       */
      const safeTitle = escapeHtml(title);
      const safeMessage = escapeHtml(message);
      const safeRequestId = escapeHtml(requestId.slice(0, 6));

      await sendMail({
        to: userEmail,

        // The subject is a plain-text header, not HTML: escaping it would print
        // `&amp;` to the customer.
        subject: `${title} - ShipIN`,

        html: `
          <div
            style="
              font-family: Arial, sans-serif;
              max-width: 600px;
              margin: 0 auto;
              color: #111827;
            "
          >
            <h2>
              ${safeTitle}
            </h2>

            <p>
              ${safeMessage}
            </p>

            <p>
              Request:
              <strong>
                #${safeRequestId}
              </strong>
            </p>

            <p
              style="
                margin-top: 32px;
                color: #6b7280;
                font-size: 14px;
              "
            >
              ShipIN
            </p>

            ${
              unsubscribeUrl
                ? `<p style="margin-top:8px;color:#6b7280;font-size:12px">
              You are receiving this because of an order on your ShipIN account.
              <a href="${unsubscribeUrl}" style="color:#6b7280;text-decoration:underline">
                Unsubscribe from these emails
              </a>
            </p>`
                : ""
            }
          </div>
        `,
        ...(unsubscribeUrl
          ? { headers: buildUnsubscribeHeaders(unsubscribeUrl) }
          : {}),
      });
    } catch (error) {
      /*
       * Email failure must not fail the
       * underlying ShipIN operation.
       */
      console.error("Email notification failed:", error);
    }
  }
}
