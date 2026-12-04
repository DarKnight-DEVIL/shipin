/**
 * Admin-side client for the support queue.
 *
 * `subscribeToAllSupportTickets` reads every ticket regardless of owner —
 * an administrator-only view the Firestore rules allow; reads need no
 * audit and stay client-side. The admin WRITES (resolve, mark-read) go
 * through the admin API routes now: they used to be direct browser-side
 * `updateDoc` calls in the shared support client, allowed only by the
 * admin clause of the rules and invisible to the audit trail.
 *
 * Customer-side code must not import this module — the boundary check
 * (`npm run check:client-admin-boundary`) fails the build on it.
 */

import {
  collection,
  limit,
  orderBy,
  onSnapshot,
  query,
} from "firebase/firestore";

import { db } from "@/lib/firebaseDb";
import { customerApi } from "@/lib/customerApiClient";
import { toShipINError } from "@/utils/errors";
import { SUPPORT_TICKET_LIMIT } from "@/features/support/client";
import type { SupportTicket } from "@/types/support";

export function subscribeToAllSupportTickets(
  callback: (tickets: SupportTicket[]) => void
): () => void {
  const q = query(
    collection(db, "supportTickets"),
    orderBy("createdAt", "desc"),
    // firestore-list: internal — the admin sidebar shows the newest queue.
    limit(SUPPORT_TICKET_LIMIT)
  );
  return onSnapshot(q, (snapshot) => {
    callback(
      snapshot.docs.map((doc) => ({
        id: doc.id,
        ...(doc.data() as Omit<SupportTicket, "id">),
      }))
    );
  });
}

export async function resolveSupportTicket(ticketId: string): Promise<void> {
  try {
    await customerApi(
      `/api/admin/support/${encodeURIComponent(ticketId)}/resolve`,
      { method: "POST" }
    );
  } catch (error) {
    throw toShipINError(error);
  }
}

export async function markSupportTicketRead(ticketId: string): Promise<void> {
  try {
    await customerApi(
      `/api/admin/support/${encodeURIComponent(ticketId)}/read`,
      {
        method: "POST",
      }
    );
  } catch (error) {
    throw toShipINError(error);
  }
}
