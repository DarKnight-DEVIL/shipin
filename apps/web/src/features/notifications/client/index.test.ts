import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { QueryDocumentSnapshot } from "firebase/firestore";

const mocks = vi.hoisted(() => ({
  getDocs: vi.fn(),
  getDoc: vi.fn(),
  getCountFromServer: vi.fn(),
  onSnapshot: vi.fn(),
  customerApi: vi.fn(),
}));

vi.mock("firebase/firestore", () => ({
  collection: vi.fn((_db: unknown, ...path: string[]) => ({
    path: path.join("/"),
  })),
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join("/") })),
  query: vi.fn((ref: unknown) => ({ ref })),
  where: vi.fn(() => ({})),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  startAfter: vi.fn(() => ({})),
  getDocs: mocks.getDocs,
  getDoc: mocks.getDoc,
  getCountFromServer: mocks.getCountFromServer,
  onSnapshot: mocks.onSnapshot,
}));
vi.mock("@/lib/firebaseDb", () => ({ db: {} }));
vi.mock("@/lib/customerApiClient", () => ({ customerApi: mocks.customerApi }));

import {
  clearReadNotifications,
  createNotification,
  deleteNotification,
  getNotificationPage,
  getNotificationPreferences,
  getUnreadCount,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATION_FEED_LIMIT,
  NOTIFICATION_PAGE_SIZE,
  saveNotificationPreferences,
  subscribeToNotifications,
} from "./index";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@/types/notificationPreferences";

const docs = (...ids: string[]) => ({
  docs: ids.map((id) => ({
    id,
    data: () => ({ title: id, userId: "user-1" }),
  })),
});

const ids = (count: number) =>
  Array.from({ length: count }, (_, index) => `n-${index + 1}`);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDocs.mockReset();
  mocks.getDoc.mockReset();
  mocks.getCountFromServer.mockReset();
  mocks.onSnapshot.mockReset();
  mocks.customerApi.mockReset().mockResolvedValue({ success: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createNotification", () => {
  it("posts the notification and returns its id", async () => {
    mocks.customerApi.mockResolvedValue({ notificationId: "n-1" });

    await expect(
      createNotification("user-1", "req-1", "Quote ready", "Open it", "quote")
    ).resolves.toBe("n-1");
    expect(mocks.customerApi).toHaveBeenCalledWith("/api/notifications", {
      method: "POST",
      body: {
        userId: "user-1",
        requestId: "req-1",
        title: "Quote ready",
        message: "Open it",
        type: "quote",
      },
    });
  });

  it("wraps API failures", async () => {
    mocks.customerApi.mockRejectedValue(new Error("permission-denied"));

    await expect(
      createNotification("u", null, "t", "m", "payment")
    ).rejects.toMatchObject({
      name: "AuthorizationError",
    });
  });
});

describe("getNotificationPage", () => {
  it("returns one page plus a cursor while older notifications remain", async () => {
    mocks.getDocs.mockResolvedValue(docs(...ids(NOTIFICATION_PAGE_SIZE + 1)));
    const firestore = await import("firebase/firestore");

    const page = await getNotificationPage("user-1");

    expect(page.notifications).toHaveLength(NOTIFICATION_PAGE_SIZE);
    // One row past the page came back: that row is how `hasMore` is known
    // without a second query, and the last returned row becomes the cursor.
    expect(firestore.limit).toHaveBeenCalledWith(NOTIFICATION_PAGE_SIZE + 1);
    expect(page.hasMore).toBe(true);
    expect((page.nextCursor as unknown as { id: string }).id).toBe(
      `n-${NOTIFICATION_PAGE_SIZE}`
    );
  });

  it("ends the history when the last page is short", async () => {
    mocks.getDocs.mockResolvedValue(docs("n-1", "n-2"));

    const page = await getNotificationPage("user-1");

    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeNull();
  });

  it("resumes from the cursor it was given", async () => {
    const cursor = { id: "n-2", data: () => ({}) };
    mocks.getDocs.mockResolvedValue(docs("n-3"));
    const firestore = await import("firebase/firestore");

    await getNotificationPage("user-1", {
      cursor: cursor as unknown as QueryDocumentSnapshot,
    });

    expect(firestore.startAfter).toHaveBeenCalledWith(cursor);
  });

  it("wraps read failures", async () => {
    mocks.getDocs.mockRejectedValue(new Error("offline"));

    await expect(getNotificationPage("user-1")).rejects.toBeInstanceOf(Error);
  });

  it("puts a type chip into the query", async () => {
    mocks.getDocs.mockResolvedValue(docs("n-1"));
    const firestore = await import("firebase/firestore");

    await getNotificationPage("user-1", { filter: "orders" });

    expect(firestore.where).toHaveBeenCalledWith("type", "in", [
      "order",
      "request",
      "quote",
      "purchase",
    ]);
  });

  it("asks for unread rows instead of filtering them after the fact", async () => {
    mocks.getDocs.mockResolvedValue(docs("n-1"));
    const firestore = await import("firebase/firestore");

    await getNotificationPage("user-1", { filter: "unread" });

    expect(firestore.where).toHaveBeenCalledWith("read", "==", false);
  });
});

describe("getUnreadCount", () => {
  it("returns the aggregate count", async () => {
    mocks.getCountFromServer.mockResolvedValue({
      data: () => ({ count: 7 }),
    });

    await expect(getUnreadCount("user-1")).resolves.toBe(7);
  });

  it("wraps count failures", async () => {
    mocks.getCountFromServer.mockRejectedValue(new Error("offline"));

    await expect(getUnreadCount("user-1")).rejects.toBeInstanceOf(Error);
  });
});

describe("notification mutations", () => {
  it("marks one notification read", async () => {
    await markNotificationRead("n-1");

    expect(mocks.customerApi).toHaveBeenCalledWith("/api/notifications/n-1", {
      method: "PATCH",
      body: { read: true },
    });
  });

  it("deletes a notification", async () => {
    await deleteNotification("n-1");

    expect(mocks.customerApi).toHaveBeenCalledWith("/api/notifications/n-1", {
      method: "DELETE",
    });
  });

  it("marks everything read and returns the count", async () => {
    mocks.customerApi.mockResolvedValue({ count: 7 });

    await expect(markAllNotificationsRead("user-1")).resolves.toBe(7);
    expect(mocks.customerApi).toHaveBeenCalledWith(
      "/api/notifications/read-all",
      {
        method: "POST",
      }
    );
  });

  it("clears read notifications and returns the count", async () => {
    mocks.customerApi.mockResolvedValue({ count: 3 });

    await expect(clearReadNotifications("user-1")).resolves.toBe(3);
    expect(mocks.customerApi).toHaveBeenCalledWith(
      "/api/notifications/clear-read",
      {
        method: "POST",
      }
    );
  });

  it("wraps mutation failures", async () => {
    mocks.customerApi.mockRejectedValue(new Error("offline"));

    await expect(markNotificationRead("n-1")).rejects.toBeInstanceOf(Error);
    await expect(deleteNotification("n-1")).rejects.toBeInstanceOf(Error);
    await expect(markAllNotificationsRead("u")).rejects.toBeInstanceOf(Error);
    await expect(clearReadNotifications("u")).rejects.toBeInstanceOf(Error);
  });
});

describe("subscribeToNotifications", () => {
  it("bounds the realtime feed to the newest notifications", async () => {
    mocks.onSnapshot.mockReturnValue(vi.fn());
    const firestore = await import("firebase/firestore");

    subscribeToNotifications("user-1", () => {});

    expect(firestore.limit).toHaveBeenCalledWith(NOTIFICATION_FEED_LIMIT);
  });

  it("delivers mapped notifications and returns the unsubscribe function", () => {
    const unsubscribe = vi.fn();
    let emit: (snapshot: unknown) => void = () => {};
    mocks.onSnapshot.mockImplementation(
      (_query: unknown, callback: (snapshot: unknown) => void) => {
        emit = callback;
        return unsubscribe;
      }
    );

    const received: unknown[] = [];
    const stop = subscribeToNotifications("user-1", (items) =>
      received.push(items)
    );
    emit(docs("n-1"));

    expect(received).toEqual([[{ id: "n-1", title: "n-1", userId: "user-1" }]]);
    expect(stop).toBe(unsubscribe);
  });
});

describe("notification preferences", () => {
  it("returns defaults when the user document is missing", async () => {
    mocks.customerApi.mockResolvedValue({ notifications: null });

    await expect(getNotificationPreferences("user-1")).resolves.toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES
    );
    expect(mocks.customerApi).toHaveBeenCalledWith(
      "/api/notifications/preferences"
    );
  });

  it("returns defaults when nothing is saved yet", async () => {
    mocks.customerApi.mockResolvedValue({ notifications: null });

    await expect(getNotificationPreferences("user-1")).resolves.toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES
    );
  });

  it("merges partial saved preferences over the defaults", async () => {
    mocks.customerApi.mockResolvedValue({
      notifications: {
        channels: { whatsapp: true },
        whatsapp: { phone: "+919876543210" },
        categories: { support: false },
      },
    });

    const result = await getNotificationPreferences("user-1");

    expect(result.channels).toEqual({
      inApp: true,
      email: true,
      whatsapp: true,
    });
    expect(result.whatsapp.phone).toBe("+919876543210");
    expect(result.categories).toEqual({
      quote: true,
      payment: true,
      warehouse: true,
      shipping: true,
      delivery: true,
      support: false,
    });
  });

  it("falls back to defaults when the read fails", async () => {
    mocks.customerApi.mockRejectedValue(new Error("offline"));

    await expect(getNotificationPreferences("user-1")).resolves.toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES
    );
    expect(console.error).toHaveBeenCalled();
  });

  it("saves preferences through the API", async () => {
    await saveNotificationPreferences(
      "user-1",
      DEFAULT_NOTIFICATION_PREFERENCES
    );

    expect(mocks.customerApi).toHaveBeenCalledWith(
      "/api/notifications/preferences",
      {
        method: "PATCH",
        body: DEFAULT_NOTIFICATION_PREFERENCES,
      }
    );
  });

  it("wraps save failures", async () => {
    mocks.customerApi.mockRejectedValue(new Error("offline"));

    await expect(
      saveNotificationPreferences("user-1", DEFAULT_NOTIFICATION_PREFERENCES)
    ).rejects.toBeInstanceOf(Error);
  });
});
