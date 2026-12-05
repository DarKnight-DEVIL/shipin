/**
 * @fileoverview Notifications feature – barrel export.
 */

export type { Notification } from "./types";

export {
  createNotification,
  markNotificationRead,
  deleteNotification,
  markAllNotificationsRead,
  clearReadNotifications,
  subscribeToNotifications,
  getNotificationPreferences,
  saveNotificationPreferences,
} from "./client/index";
