"use client";

import { useEffect, useMemo, useState } from "react";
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
  markNotificationRead,
  deleteNotification,
  markAllNotificationsRead,
  clearReadNotifications,
} from "@/features/notifications/client";

type Filter = "all" | "unread" | "orders" | "payments" | "shipping" | "support";

const FILTERS: { id: Filter; label: string }[] = [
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
  const [filter, setFilter] = useState<Filter>("all");
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged(async (user) => {
      if (!user) {
        setNotifications([]);
        setLoading(false);
        return;
      }

      try {
        const page = await getNotificationPage(user.uid);
        setNotifications(page.notifications);
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch (error) {
        console.error("Failed to load notifications:", error);
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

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

  const unreadCount = notifications.filter((n) => !n.read).length;
  const hasRead = notifications.some((n) => n.read);
  // With older pages still unloaded, both numbers are lower bounds, not totals.
  const countsArePartial = hasMore;

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (filter === "all") return true;
      if (filter === "unread") return !n.read;
      if (filter === "payments") return n.type === "payment";
      if (filter === "support") return (n.type as string) === "support";
      if (filter === "shipping") {
        return [
          "shipment",
          "shipped",
          "tracking",
          "warehouse",
          "delivered",
        ].includes(n.type);
      }
      if (filter === "orders") {
        return ["order", "request", "quote", "purchase"].includes(n.type);
      }
      return true;
    });
  }, [notifications, filter]);

  async function handleMarkRead(notification: Notification) {
    if (notification.read) return;
    try {
      await markNotificationRead(notification.id);
      setNotifications((current) =>
        current.map((item) =>
          item.id === notification.id ? { ...item, read: true } : item
        )
      );
    } catch (error) {
      console.error("Failed to mark notification read:", error);
    }
  }

  async function handleDelete(notificationId: string) {
    try {
      await deleteNotification(notificationId);
      setNotifications((current) =>
        current.filter((item) => item.id !== notificationId)
      );
      setOpenMenu(null);
    } catch (error) {
      console.error("Failed to delete notification:", error);
    }
  }

  async function handleMarkAllRead() {
    const user = auth.currentUser;
    if (!user) return;
    try {
      await markAllNotificationsRead(user.uid);
      setNotifications((current) => current.map((n) => ({ ...n, read: true })));
    } catch (error) {
      console.error("Failed to mark all notifications read:", error);
    }
  }

  async function handleClearRead() {
    const user = auth.currentUser;
    if (!user) return;
    if (!notifications.some((n) => n.read)) return;
    await clearReadNotifications(user.uid);
    setNotifications((current) => current.filter((n) => !n.read));
  }

  async function handleLoadMore() {
    const user = auth.currentUser;
    if (!user || !cursor || loadingMore) return;

    setLoadingMore(true);
    try {
      const page = await getNotificationPage(user.uid, { cursor });
      setNotifications((current) => [...current, ...page.notifications]);
      setCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch (error) {
      console.error("Failed to load more notifications:", error);
    } finally {
      setLoadingMore(false);
    }
  }

  if (loading) {
    return (
      <div className="app-page">
        <div className="mb-6 h-6 w-40 animate-pulse rounded bg-[var(--surface-3)]" />
        <div className="mb-4 flex gap-2">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-7 w-16 animate-pulse rounded-full bg-[var(--surface-3)]"
            />
          ))}
        </div>
        <div className="app-panel app-panel-flush">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-16 animate-pulse border-t border-[var(--border)] first:border-t-0"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="app-page">
      <PageHeader
        title="Notifications"
        subtitle={
          unreadCount > 0
            ? `${unreadCount}${countsArePartial ? "+" : ""} unread`
            : "You're up to date"
        }
        actions={
          <>
            {unreadCount > 0 && (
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
          const count =
            f.id === "all"
              ? notifications.length
              : f.id === "unread"
                ? unreadCount
                : undefined;

          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              data-active={active}
              className="app-chip"
            >
              {f.label}
              {count !== undefined && (
                <span className="ml-1.5 tabular-nums opacity-70">
                  {count}
                  {countsArePartial ? "+" : ""}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* List */}
      {filteredNotifications.length === 0 ? (
        <EmptyState
          icon={<BellOff size={22} />}
          title={
            filter === "unread"
              ? countsArePartial
                ? "No unread so far"
                : "No unread notifications"
              : "Nothing here"
          }
          description={
            filter === "all"
              ? "Updates about requests, payments, and shipping will show up here."
              : countsArePartial
                ? "None in the notifications loaded so far — load older ones to check further back."
                : "Try another filter."
          }
        />
      ) : (
        <ul className="app-panel app-panel-flush app-list">
          {filteredNotifications.map((notification) => {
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
                          onClick={async () => {
                            await handleMarkRead(notification);
                            setOpenMenu(null);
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

      {hasMore && (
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
