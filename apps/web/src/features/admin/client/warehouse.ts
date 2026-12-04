/**
 * Admin-side client for the warehouse workflow.
 *
 * Every function here used to live in `features/requests/client/warehouse.ts`
 * and wrote request state with direct browser-side `updateDoc` calls —
 * writes that only worked because the Firestore rules happen to allow
 * administrators. The server routes for the same operations already existed
 * (`/api/admin/requests/[id]/warehouse/*`, with validation and an audit
 * trail), so the panels were bypassing the checked path and duplicating its
 * semantics client-side. These functions now call the routes; the semantics
 * (including the notification side-effects the routes send) are the
 * route's, not a browser copy of them.
 *
 * Customer-side code must not import this module — the boundary check
 * (`npm run check:client-admin-boundary`) fails the build on it.
 */

import { customerApi } from "@/lib/customerApiClient";
import { toShipINError } from "@/utils/errors";
import { getAdminRequestPage } from "@/features/admin/client/requestQueueClient";
import { REQUEST_STATUS } from "../../requests/services/requestStatus";
import type { Request } from "@/types/request";

/** The statuses the warehouse board shows, as one `in` query server-side. */
const WAREHOUSE_STATUSES = [
  REQUEST_STATUS.warehouse_received,
  REQUEST_STATUS.ready_for_international_shipping,
  REQUEST_STATUS.packed,
] as const;

/**
 * The warehouse board, in bounded pages.
 *
 * This used to be a client-SDK `getDocs` over every request in three
 * statuses — the same unbounded read the admin queue shipped with (see
 * docs/AUDIT.md §2.3). It pages through `/api/admin/requests`, which
 * serves the three statuses as one `in` query and returns whole documents.
 */
export async function getWarehouseInventory(): Promise<Request[]> {
  try {
    const collected: Request[] = [];
    let cursor: string | null = null;

    // Same safety net as the admin queue client: 200 pages is 20,000 rows.
    for (let page = 0; page < 200; page += 1) {
      const result = await getAdminRequestPage({
        statuses: WAREHOUSE_STATUSES,
        cursor,
      });
      collected.push(...result.requests);

      if (!result.hasMore || !result.nextCursor) return collected;
      cursor = result.nextCursor;
    }

    return collected;
  } catch (error) {
    throw toShipINError(error);
  }
}

export async function saveWarehouseInspection(
  requestId: string,
  data: {
    weight: number;
    length: number;
    width: number;
    height: number;
    condition: string;
  }
): Promise<void> {
  try {
    await customerApi<{ success: boolean }>(
      `/api/admin/requests/${encodeURIComponent(requestId)}/warehouse/inspection`,
      { method: "POST", body: data }
    );
  } catch (error) {
    throw toShipINError(error);
  }
}

export async function startStorageTimer(requestId: string): Promise<void> {
  try {
    // The route derives the grace window and daily fine from the stored
    // request (shipping preference and box size), so the caller passes
    // nothing — the server's read is the authority, not the browser's copy.
    await customerApi<{ success: boolean }>(
      `/api/admin/requests/${encodeURIComponent(requestId)}/warehouse/storage-timer`,
      { method: "POST" }
    );
  } catch (error) {
    throw toShipINError(error);
  }
}

export async function updateWarehouseChecklist(
  requestId: string,
  checklist: Partial<{
    packageReceived?: boolean;
    inspectionCompleted?: boolean;
    photosUploaded?: boolean;
    measured?: boolean;
    readyForShipment?: boolean;
  }>
): Promise<void> {
  try {
    await customerApi<{ success: boolean }>(
      `/api/admin/requests/${encodeURIComponent(requestId)}/warehouse/checklist`,
      { method: "POST", body: checklist }
    );
  } catch (error) {
    throw toShipINError(error);
  }
}
