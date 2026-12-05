import {
  collection,
  query,
  where,
  limit,
  startAfter,
  getCountFromServer,
  getDocs,
  orderBy,
  onSnapshot,
} from "firebase/firestore";
import type { QueryDocumentSnapshot } from "firebase/firestore";

export { WHATSAPP_COUNTRIES } from "../services/whatsappCountries";

import { db } from "@/lib/firebaseDb";
import { customerApi } from "@/lib/customerApiClient";
import type { Notification } from "@/types/notification";
import type { NotificationPreferences } from "@/types/notificationPreferences";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@/types/notificationPreferences";
import { toShipINError } from "@/utils/errors";

/**
 * Browser-safe notification client.
 *
 * The write itself belongs to the Admin SDK (`./server.ts`, called by
 * `POST /api/notifications`): the browser cannot hold service credentials.
 * This wrapper exists so UI code does not hand-roll the fetch, and it adds
 * nothing else — do not inline a second write path here.
 */
export async function createNotification(
  userId: string,
  requestId: string | null,
  title: string,
  message: string,
  type: Notification["type"]
): Promise<string> {
  try {
    const result = await customerApi<{ notificationId: string }>(
      "/api/notifications",
      {
        method: "POST",
        body: { userId, requestId, title, message, type },
      }
    );

    return result.notificationId;
  } catch (error) {
    throw toShipINError(error);
  }
}

function toNotification(doc: QueryDocumentSnapshot): Notification {
  return { id: doc.id, ...(doc.data() as Omit<Notification, "id">) };
}

export interface NotificationPage {
  notifications: Notification[];
  /** Hand back on the next call; null once the history is exhausted. */
  nextCursor: QueryDocumentSnapshot | null;
  hasMore: boolean;
}

export type NotificationFilter =
  "all" | "unread" | "orders" | "payments" | "shipping" | "support";

/**
 * The notification types behind each chip.
 *
 * These live beside the query because they are now a query constraint: a chip
 * selects a page of matching notifications rather than hiding rows that were
 * downloaded anyway. The lists must stay within Firestore's `in` cap.
 */
const FILTER_TYPES: Record<
  Exclude<NotificationFilter, "all" | "unread">,
  readonly string[]
> = {
  orders: ["order", "request", "quote", "purchase"],
  payments: ["payment"],
  shipping: ["shipment", "shipped", "tracking", "warehouse", "delivered"],
  support: ["support"],
};

/**
 * The page query for one chip.
 *
 * Each chip is its own query with a literal filter rather than one query with a
 * filter spliced in at runtime: `scripts/check-firestore-indexes.mjs` reads
 * queries statically, and a spliced filter is invisible to it — a missing or
 * renamed index would then only surface as an empty page in production.
 */
function notificationPageQuery(
  userId: string,
  filter: NotificationFilter,
  cursor: QueryDocumentSnapshot | null
) {
  if (filter === "unread") {
    return query(
      collection(db, "notifications"),
      where("userId", "==", userId),
      where("read", "==", false),
      orderBy("createdAt", "desc"),
      ...(cursor ? [startAfter(cursor)] : []),
      // firestore-list: pagination — one row past the page, so `hasMore` is exact.
      limit(PAGE_QUERY_SIZE)
    );
  }

  if (filter !== "all") {
    return query(
      collection(db, "notifications"),
      where("userId", "==", userId),
      where("type", "in", [...FILTER_TYPES[filter]]),
      orderBy("createdAt", "desc"),
      ...(cursor ? [startAfter(cursor)] : []),
      // firestore-list: pagination — one row past the page, so `hasMore` is exact.
      limit(PAGE_QUERY_SIZE)
    );
  }

  return query(
    collection(db, "notifications"),
    where("userId", "==", userId),
    orderBy("createdAt", "desc"),
    ...(cursor ? [startAfter(cursor)] : []),
    // firestore-list: pagination — one row past the page, so `hasMore` is exact.
    limit(PAGE_QUERY_SIZE)
  );
}

/**
 * One page of the customer's notification history, newest first.
 *
 * Asks for one document more than it returns: `hasMore` is then knowable
 * without a second query, and the last returned document is the cursor for the
 * next page. `filter` is part of the query, so a filtered page holds matching
 * notifications rather than whichever matches happen to be loaded.
 */
export async function getNotificationPage(
  userId: string,
  {
    filter = "all",
    cursor = null,
  }: { filter?: NotificationFilter; cursor?: QueryDocumentSnapshot | null } = {}
): Promise<NotificationPage> {
  try {
    const snapshot = await getDocs(
      notificationPageQuery(userId, filter, cursor)
    );
    const page = snapshot.docs.slice(0, NOTIFICATION_PAGE_SIZE);
    const hasMore = snapshot.docs.length > NOTIFICATION_PAGE_SIZE;

    return {
      notifications: page.map(toNotification),
      nextCursor: hasMore ? (page.at(-1) ?? null) : null,
      hasMore,
    };
  } catch (error) {
    throw toShipINError(error);
  }
}

/**
 * How many notifications are unread, counted by Firestore.
 *
 * The page's list is filtered by the active chip, so it cannot count unread rows
 * for the header or decide whether "Mark all read" applies. A count aggregate
 * answers that without downloading the rows; a filter with no ordering needs no
 * composite index.
 */
export async function getUnreadCount(userId: string): Promise<number> {
  try {
    const snapshot = await getCountFromServer(
      query(
        collection(db, "notifications"),
        where("userId", "==", userId),
        where("read", "==", false)
      )
    );

    return snapshot.data().count;
  } catch (error) {
    throw toShipINError(error);
  }
}

export async function markNotificationRead(
  notificationId: string
): Promise<void> {
  try {
    await customerApi<{ success: boolean }>(
      `/api/notifications/${notificationId}`,
      {
        method: "PATCH",
        body: { read: true },
      }
    );
  } catch (error) {
    throw toShipINError(error);
  }
}

export async function deleteNotification(
  notificationId: string
): Promise<void> {
  try {
    await customerApi<{ success: boolean }>(
      `/api/notifications/${notificationId}`,
      {
        method: "DELETE",
      }
    );
  } catch (error) {
    throw toShipINError(error);
  }
}

export async function markAllNotificationsRead(
  userId: string
): Promise<number> {
  try {
    void userId;

    const result = await customerApi<{ count: number }>(
      "/api/notifications/read-all",
      {
        method: "POST",
      }
    );

    return result.count;
  } catch (error) {
    throw toShipINError(error);
  }
}

export async function clearReadNotifications(userId: string): Promise<number> {
  try {
    void userId;

    const result = await customerApi<{ count: number }>(
      "/api/notifications/clear-read",
      {
        method: "POST",
      }
    );

    return result.count;
  } catch (error) {
    throw toShipINError(error);
  }
}

/**
 * Most recent notifications held live in the browser.
 *
 * The listener used to carry every notification the account had ever received,
 * so a long-lived customer paid for their whole history on each snapshot. The
 * feed and the unread badge only ever show the newest few, so the subscription
 * is bounded; `useUnreadNotifications` therefore saturates at this number.
 */
export const NOTIFICATION_FEED_LIMIT = 30;

/** One page of the history: enough to fill the list, small enough to page fast. */
export const NOTIFICATION_PAGE_SIZE = 20;

/**
 * One page plus the lookahead row, shared by the three chip queries so a
 * page-size change cannot land in one branch and miss the others.
 */
const PAGE_QUERY_SIZE = NOTIFICATION_PAGE_SIZE + 1;

export function subscribeToNotifications(
  userId: string,
  callback: (notifications: Notification[]) => void
): () => void {
  const q = query(
    collection(db, "notifications"),
    where("userId", "==", userId),
    orderBy("createdAt", "desc"),
    // firestore-list: internal — the unread badge saturates at this window.
    limit(NOTIFICATION_FEED_LIMIT)
  );
  return onSnapshot(q, (snapshot) => {
    callback(snapshot.docs.map(toNotification));
  });
}

export async function getNotificationPreferences(
  userId: string
): Promise<NotificationPreferences> {
  try {
    void userId;

    const saved = await customerApi<{
      notifications?: Partial<NotificationPreferences> | null;
    }>("/api/notifications/preferences").then((result) => result.notifications);
    if (!saved) {
      return DEFAULT_NOTIFICATION_PREFERENCES;
    }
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
  } catch (error) {
    console.error("Failed to load notification preferences:", error);
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
}

export async function saveNotificationPreferences(
  userId: string,
  preferences: NotificationPreferences
): Promise<void> {
  try {
    void userId;

    await customerApi<{ success: boolean }>("/api/notifications/preferences", {
      method: "PATCH",
      body: preferences,
    });
  } catch (error) {
    throw toShipINError(error);
  }
}
