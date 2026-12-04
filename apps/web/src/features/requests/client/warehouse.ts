/**
 * Customer-side client for the request approval flow.
 *
 * This module used to carry the whole warehouse workflow — admin inspection,
 * photos, storage timer, checklist — as direct browser-side writes. Those
 * were admin operations living in customer code, and the one customer
 * function here (`approveInternationalShipment`) did a direct `updateDoc`
 * on `requests`, which the Firestore rules deny to customers — so the
 * approval button on the invoice page failed with a permission error every
 * time it was pressed.
 *
 * The admin functions moved to `features/admin/client/warehouse.ts` (they
 * now call the admin API routes that already existed for them). This module
 * keeps the one customer action, which now goes through the customer route
 * that checks ownership and enforces the state machine server-side.
 */

import { customerApi } from "@/lib/customerApiClient";
import { toShipINError } from "@/utils/errors";

/**
 * The customer approves the international leg of their own request.
 *
 * Only valid while the request is `warehouse_received` and the customer
 * chose the "approval" shipping preference; the route enforces both and
 * answers 409 otherwise.
 */
export async function approveInternationalShipment(
  requestId: string
): Promise<void> {
  try {
    await customerApi<{ success: boolean }>(
      `/api/requests/${encodeURIComponent(requestId)}/approve-international`,
      { method: "POST" }
    );
  } catch (error) {
    throw toShipINError(error);
  }
}
