import { NextRequest, NextResponse } from "next/server";

import { withErrorHandler, createShipINError } from "@/utils/errors";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import { getFeatureFlagStates } from "@/lib/featureFlags";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/admin/feature-flags
 *
 * The current state of every registered flag, with the source that decided
 * it: a runtime switch an admin set, an env default pinned for this
 * deployment, or the registry default. Admin only; no secrets here - the
 * flags are booleans about product surfaces.
 */
export const GET = withErrorHandler(async (req: NextRequest) => {
  try {
    await requireAdmin(req);
  } catch (error) {
    const authError = getAdminAuthError(error);
    throw createShipINError(
      authError.error,
      "AUTHORIZATION_ERROR",
      authError.status
    );
  }

  const flags = await getFeatureFlagStates();

  return NextResponse.json(
    { flags },
    { status: 200, headers: { ...NO_STORE } }
  );
});
