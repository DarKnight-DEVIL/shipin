// @vitest-environment happy-dom

/**
 * Optimistic mark-read on the notifications page.
 *
 * The row used to stay unread until the PATCH returned, and the row is also a
 * link that leaves the page, so a customer could read a notification and see it
 * unread again after Back. These tests pin the new contract: the row and the
 * header count change at once, and both come back if the write fails.
 *
 * The Firestore client, the auth listener and the toast are mocked; only the
 * page's own state handling is under test.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  getNotificationPage: vi.fn(),
  getUnreadCount: vi.fn(),
  markNotificationRead: vi.fn(),
  deleteNotification: vi.fn(),
  markAllNotificationsRead: vi.fn(),
  clearReadNotifications: vi.fn(),
}));

vi.mock("@/features/notifications/client", () => mocks);

vi.mock("@/lib/firebase", () => ({
  auth: {
    onAuthStateChanged: (callback: (user: { uid: string }) => void) => {
      callback({ uid: "user-1" });
      return () => {};
    },
  },
}));

import NotificationsPage from "./page";
import type { Notification } from "@/types/notification";

const NOTIFICATION = {
  id: "n-1",
  userId: "user-1",
  title: "Order shipped",
  message: "Your package left the warehouse.",
  type: "shipment",
  read: false,
} as Notification;

async function renderWithOneUnread() {
  mocks.getNotificationPage.mockResolvedValue({
    notifications: [NOTIFICATION],
    nextCursor: null,
    hasMore: false,
  });
  mocks.getUnreadCount.mockResolvedValue(1);

  render(<NotificationsPage />);
  await screen.findByText("Order shipped");
  await screen.findByText("1 unread");
}

function markReadFromMenu() {
  fireEvent.click(screen.getByLabelText("Options"));
  fireEvent.click(screen.getByRole("button", { name: "Mark as read" }));
}

describe("notifications page mark-read", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getNotificationPage.mockReset();
    mocks.getUnreadCount.mockReset();
    mocks.markNotificationRead.mockReset();
  });

  it("marks the row read before the write returns", async () => {
    // Never settles: any visible change proves the page did not wait for it.
    mocks.markNotificationRead.mockReturnValue(new Promise(() => {}));

    await renderWithOneUnread();
    markReadFromMenu();

    expect(mocks.markNotificationRead).toHaveBeenCalledWith("n-1");
    expect(screen.getByText("You're up to date")).toBeInTheDocument();

    // The menu offers "Mark as read" only while the row is unread.
    fireEvent.click(screen.getByLabelText("Options"));
    expect(
      screen.queryByRole("button", { name: "Mark as read" })
    ).not.toBeInTheDocument();
  });

  it("puts the row and the count back when the write fails", async () => {
    mocks.markNotificationRead.mockRejectedValueOnce(new Error("offline"));

    await renderWithOneUnread();
    markReadFromMenu();

    await waitFor(() => {
      expect(screen.getByText("1 unread")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText("Options"));
    expect(
      screen.getByRole("button", { name: "Mark as read" })
    ).toBeInTheDocument();
  });
});
