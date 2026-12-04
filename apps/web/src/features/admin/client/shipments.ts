/**
 * Admin-side client for shipment consolidation.
 *
 * These functions were admin operations living in the customer shipments
 * client; they moved here so the boundary check
 * (`npm run check:client-admin-boundary`) can hold the line: customer code
 * never imports admin modules, and admin code imports customer modules only
 * through the declared shared allowlist.
 *
 * They still write through the browser SDK — the Firestore rules allow
 * administrators, so the enforcement lives in the rules. Moving these
 * behind `/api/admin` routes (with audit rows) is the follow-up
 * purification; this module is the boundary fix.
 */

import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";

import { db } from "@/lib/firebaseDb";
import { getUserShipmentsPage } from "@/features/shipments/client/shipments";
import type { Shipment } from "@/types/shipment";

export async function createShipment(userId: string) {
  const ref = await addDoc(collection(db, "shipments"), {
    userId,

    requestIds: [],

    status: "building",

    tracking: "",

    courier: "",

    weight: 0,

    length: 0,

    width: 0,

    height: 0,

    createdAt: serverTimestamp(),

    updatedAt: serverTimestamp(),
  });

  return ref.id;
}

export async function addRequestToShipment(
  shipmentId: string,
  requestId: string
) {
  const shipmentRef = doc(db, "shipments", shipmentId);

  const requestRef = doc(db, "requests", requestId);

  // Both writes describe one fact, so they commit together: a shipment that
  // lists a request the request does not point back to is a corrupt pair.
  await runTransaction(db, async (transaction) => {
    const shipmentSnap = await transaction.get(shipmentRef);

    if (!shipmentSnap.exists()) {
      throw new Error("Shipment not found.");
    }

    transaction.update(shipmentRef, {
      requestIds: arrayUnion(requestId),

      updatedAt: serverTimestamp(),
    });

    transaction.update(requestRef, {
      consolidation: {
        enabled: true,

        shipmentId,

        consolidatedAt: serverTimestamp(),
      },
    });
  });
}

/**
 * Every shipment for a customer, read page by page.
 *
 * For consolidation, which picks any open shipment. It still never issues
 * one unbounded query — the paging primitive is the customer module's.
 */
export async function getAllUserShipments(userId: string): Promise<Shipment[]> {
  const all: Shipment[] = [];
  let after: import("firebase/firestore").QueryDocumentSnapshot | null = null;

  do {
    const page = await getUserShipmentsPage(userId, { after });

    all.push(...page.shipments);
    after = page.nextPageAfter;
  } while (after);

  return all;
}
