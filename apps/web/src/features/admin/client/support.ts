/**
 * Admin-side client for the support queue.
 *
 * `subscribeToAllSupportTickets` reads every ticket regardless of owner —
 * an administrator-only view (the Firestore rules allow it, and the
 * customer hooks subscribe to their own tickets instead). It lived in the
 * customer support client, which made that module mixed; it moved here so
 * the boundary check (`npm run check:client-admin-boundary`) can hold the
 * line: the shared support client stays customer-safe, and admin-only
 * views live in admin code.
 */

import {
  collection,
  limit,
  orderBy,
  onSnapshot,
  query,
} from "firebase/firestore";

import { db } from "@/lib/firebaseDb";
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
