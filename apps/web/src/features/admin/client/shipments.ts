/**
 * Admin-side client for shipment consolidation.
 *
 * These functions were admin operations living in the customer shipments
 * client, writing Firestore directly from the browser. They now call the
 * admin API routes that own the semantics (validation, existence checks,
 * audit rows); the reads stay client-side because reads need no audit and
 * the rules already scope them.
 *
 * Customer-side code must not import this module — the boundary check
 * (`npm run check:client-admin-boundary`) fails the build on it.
 */

import { customerApi } from "@/lib/customerApiClient";
import { toShipINError } from "@/utils/errors";
import { getUserShipmentsPage } from "@/features/shipments/client/shipments";
import type { Shipment } from "@/types/shipment";

export async function createShipment(userId: string): Promise<string> {
  try {
    const result = await customerApi<{ success: boolean; shipmentId: string }>(
      "/api/admin/shipments",
      { method: "POST", body: { userId } }
    );

    return result.shipmentId;
  } catch (error) {
    throw toShipINError(error);
  }
}

export async function addRequestToShipment(
  shipmentId: string,
  requestId: string
): Promise<void> {
  try {
    await customerApi(
      `/api/admin/shipments/${encodeURIComponent(shipmentId)}/requests`,
      { method: "POST", body: { requestId } }
    );
  } catch (error) {
    throw toShipINError(error);
  }
}

/**
 * Every shipment for a customer, read page by page.
 *
 * For consolidation, which picks any open shipment. It still never issues
 * one unbounded query — the paging primitive is the customer module's,
 * which is a read-only module (see the boundary check's shared list).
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
