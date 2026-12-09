"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { QueryDocumentSnapshot } from "firebase/firestore";
import { BellOff, MoreHorizontal } from "lucide-react";

import { auth } from "@/lib/firebase";
import type { Notification } from "@/types/notification";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";

import {
  getNotificationPage,
  getUnreadCount,
  markNotificationRead,
  deleteNotification,
  markAllNotificationsRead,
  clearReadNotifications,
  type NotificationFilter,
} from "@/features/notifications/client";

const FILTERS: { id: NotificationFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "orders", label: "Orders" },
  { id: "payments", label: "Payments" },
  { id: "shipping", label: "Shipping" },
  { id: "support", label: "Support" },
];

type DateLike =
  { toDate?: () => Date; seconds?: number } | number | Date | null | undefined;

function formatDay(date: Date) {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatDate(createdAt: DateLike) {
  if (!createdAt) return "";
  if (createdAt instanceof Date) return formatDay(createdAt);
  if (typeof createdAt === "number") return formatDay(new Date(createdAt));
  try {
    const { toDate, seconds } = createdAt;
    if (typeof toDate === "function") return formatDay(toDate());
    if (typeof seconds === "number") return formatDay(new Date(seconds * 1000));
    return "";
  } catch {
    return "";
  }
}

/**
 * Loads the header's unread count, leaving it unknown rather than zero on
 * failure: a failed count must not read as "You're up to date".
 */
function loadUnreadCount(
  userId: string,
  setCount: (count: number | null) => void
) {
  getUnreadCount(userId)
    .then(setCount)
    .catch((error) => {
      console.error("Failed to count unread:", error);
      setCount(null);
    });
}

function typeLabel(type?: string) {
  switch (type) {
    case "payment":
      return "Payment";
    case "shipment":
    case "shipped":
    case "tracking":
      return "Shipping";
    case "warehouse":
      return "Warehouse";
    case "delivered":
      return "Delivered";
    case "refund":
      return "Refund";
    case "support":
      return "Support";
    case "quote":
      return "Quote";
    case "order":
    case "request":
    case "purchase":
      return "Order";
    default:
      return "Update";
  }
}

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  // null means "not known yet", which is different from zero unread.
  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    return auth.onAuthStateChanged((user) => {
      setUserId(user?.uid ?? null);
      if (!user) {
        setNotifications([]);
        setUnreadCount(null);
        setCursor(null);
        setHasMore(false);
        setLoading(false);
      }
    });
  }, []);

  // One query per chip: the filter is a constraint, and a different filter is a
  // different history, so the cursor resets with it.
  useEffect(() => {
    if (!userId) return;
    const uid = userId;
    let cancelled = false;

    async function load() {
      setLoading(true);
      setLoadFailed(false);
      setNotifications([]);
      setCursor(null);
      setHasMore(false);

      try {
        const page = await getNotificationPage(uid, { filter });
        if (cancelled) return;

        setNotifications(page.notifications);
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch (error) {
        if (cancelled) return;
        // A failed query is not an empty history: a missing index answers
        // FAILED_PRECONDITION here, and the list must not say "Nothing here".
        console.error("Failed to load notifications:", error);
        setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [userId, filter, reloadKey]);

  // The list is filtered, so the header's unread count cannot come from it.
  useEffect(() => {
    if (userId) loadUnreadCount(userId, setUnreadCount);
  }, [userId]);

  function refreshUnreadCount() {
    if (userId) loadUnreadCount(userId, setUnreadCount);
  }

  // Close menu on outside click
  useEffect(() => {
    if (!openMenu) return;
    const onDoc = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-notification-menu]")) return;
      setOpenMenu(null);
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [openMenu]);

  const hasRead = notifications.some((n) => n.read);

  /**
   * Mark one notification read.
   *
   * The write is a network round trip, and the row is also a link that leaves
   * the page, so waiting for it left the row looking unread on the way out and
   * after Back. The row and the header count now change first; a failed write
   * puts both back, because the server still holds the row as unread.
   */
  async function handleMarkRead(notification: Notification) {
    if (notification.read) return;

    const index = notifications.findIndex((n) => n.id === notification.id);

    setNotifications((current) =>
      filter === "unread"
        ? current.filter((item) => item.id !== notification.id)
        : current.map((item) =>
            item.id === notification.id ? { ...item, read: true } : item
          )
    );
    setUnreadCount((count) =>
      count === null ? count : Math.max(0, count - 1)
    );

    try {
      await markNotificationRead(notification.id);
    } catch (error) {
      console.error("Failed to mark notification read:", error);
      // Roll back. In the unread chip the row was removed, so it goes back at
      // the place it occupied, not at the end of the list.
      setNotifications((current) =>
        filter === "unread"
          ? current.some((item) => item.id === notification.id)
            ? current
            : [
                ...current.slice(0, index),
                { ...notification, read: false },
                ...current.slice(index),
              ]
          : current.map((item) =>
              item.id === notification.id ? { ...item, read: false } : item
            )
      );
      setUnreadCount((count) => (count === null ? count : count + 1));
    }
  }

  async function handleDelete(notificationId: string) {
    try {
      await deleteNotification(notificationId);
      setNotifications((current) =>
        current.filter((item) => item.id !== notificationId)
      );
      setOpenMenu(null);
      refreshUnreadCount();
    } catch (error) {
      console.error("Failed to delete notification:", error);
    }
  }

  async function handleMarkAllRead() {
    if (!userId) return;
    try {
      await markAllNotificationsRead(userId);
      setUnreadCount(0);
      if (filter === "unread") {
        // Every match is now read, so this page of the history has no rows left.
        setNotifications([]);
        setCursor(null);
        setHasMore(false);
      } else {
        setNotifications((current) =>
          current.map((n) => ({ ...n, read: true }))
        );
      }
    } catch (error) {
      console.error("Failed to mark all notifications read:", error);
    }
  }

  async function handleClearRead() {
    if (!userId) return;
    if (!notifications.some((n) => n.read)) return;
    await clearReadNotifications(userId);
    setNotifications((current) => current.filter((n) => !n.read));
  }

  async function handleLoadMore() {
    if (!userId || !cursor || loadingMore || loadFailed) return;

    setLoadingMore(true);
    try {
      const page = await getNotificationPage(userId, { filter, cursor });
      setNotifications((current) => [...current, ...page.notifications]);
      setCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch (error) {
      console.error("Failed to load more notifications:", error);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="app-page">
      <PageHeader
        title="Notifications"
        subtitle={
          !userId || unreadCount === null
            ? ""
            : unreadCount > 0
              ? `${unreadCount} unread`
              : "You're up to date"
        }
        actions={
          <>
            {unreadCount !== null && unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="app-btn app-btn-secondary app-btn-sm"
              >
                Mark all read
              </button>
            )}
            {hasRead && (
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                className="app-btn app-btn-ghost app-btn-sm"
              >
                Clear read
              </button>
            )}
          </>
        }
      />

      {/* Filters */}
      <div className="mb-4 flex flex-wrap gap-1.5">
        {FILTERS.map((f) => {
          const active = filter === f.id;

          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              data-active={active}
              className="app-chip"
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* List - the header and chips stay put while a chip loads. */}
      {loading ? (
        <div className="app-panel app-panel-flush">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-16 animate-pulse border-t border-[var(--border)] first:border-t-0"
            />
          ))}
        </div>
      ) : loadFailed ? (
        <div className="app-panel app-panel-flush px-5 py-10 text-center">
          <p className="text-[13px] font-semibold text-[var(--foreground)]">
            Couldn&apos;t load notifications
          </p>
          <p className="mx-auto mt-1 max-w-sm text-[12px] leading-5 text-[var(--muted)]">
            Something went wrong fetching this list. Try again in a moment - if
            it keeps happening, contact support.
          </p>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="app-btn app-btn-secondary app-btn-sm mt-4"
          >
            Try again
          </button>
        </div>
      ) : notifications.length === 0 ? (
        <EmptyState
          icon={<BellOff size={22} />}
          title={
            filter === "unread" ? "No unread notifications" : "Nothing here"
          }
          description={
            filter === "all"
              ? "Updates about requests, payments, and shipping will show up here."
              : "Try another filter."
          }
        />
      ) : (
        <ul className="app-panel app-panel-flush app-list">
          {notifications.map((notification) => {
            const href = notification.requestId
              ? `/requests/${notification.requestId}`
              : "/notifications";

            return (
              <li
                key={notification.id}
                className={`relative flex gap-3 px-5 py-3.5 transition-colors ${
                  !notification.read ? "bg-[var(--surface-2)]" : ""
                }`}
              >
                {!notification.read && (
                  <span className="absolute bottom-3 left-0 top-3 w-[2px] rounded-full bg-[var(--accent-solid)]" />
                )}

                <Link
                  href={href}
                  onClick={() => handleMarkRead(notification)}
                  className="min-w-0 flex-1"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
                          {typeLabel(notification.type)}
                        </span>
                        {!notification.read && (
                          <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-solid)]" />
                        )}
                      </div>
                      <p
                        className={`mt-1 text-[13px] ${
                          notification.read
                            ? "font-medium text-[var(--muted)]"
                            : "font-semibold text-[var(--foreground)]"
                        }`}
                      >
                        {notification.title}
                      </p>
                      {notification.message && (
                        <p className="mt-0.5 line-clamp-2 text-[12px] leading-5 text-[var(--muted)]">
                          {notification.message}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 pt-0.5 text-[11px] tabular-nums text-[var(--muted-soft)]">
                      {formatDate(notification.createdAt)}
                    </span>
                  </div>
                </Link>

                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenMenu(
                        openMenu === notification.id ? null : notification.id
                      );
                    }}
                    className="app-iconbtn -mr-1.5 h-7 w-7"
                    aria-label="Options"
                  >
                    <MoreHorizontal size={16} />
                  </button>

                  {openMenu === notification.id && (
                    <div
                      data-notification-menu
                      className="absolute right-0 top-8 z-50 w-40 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--card)] py-1 shadow-lg shadow-slate-950/10 dark:shadow-black/40"
                    >
                      {!notification.read && (
                        <button
                          type="button"
                          onClick={() => {
                            // Close first: the row changes optimistically, so the
                            // menu must not sit open over a row that is already read.
                            setOpenMenu(null);
                            void handleMarkRead(notification);
                          }}
                          className="w-full px-3 py-2 text-left text-[12px] text-[var(--foreground)] hover:bg-[var(--surface-2)]"
                        >
                          Mark as read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(notification.id)}
                        className="w-full px-3 py-2 text-left text-[12px] text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && !loading && !loadFailed && (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={handleLoadMore}
            disabled={loadingMore}
            className="app-btn app-btn-secondary app-btn-sm"
          >
            {loadingMore ? "Loading…" : "Load older"}
          </button>
        </div>
      )}

      <ConfirmDialog
        open={showDeleteConfirm}
        title="Clear read notifications?"
        message="This removes every notification you've already opened. Unread ones stay."
        confirmText="Clear"
        danger
        loading={clearing}
        onCancel={() => {
          if (!clearing) setShowDeleteConfirm(false);
        }}
        onConfirm={async () => {
          setClearing(true);
          try {
            await handleClearRead();
            setShowDeleteConfirm(false);
          } catch (error) {
            console.error("Failed to clear notifications:", error);
          } finally {
            setClearing(false);
          }
        }}
      />
    </div>
  );
}
