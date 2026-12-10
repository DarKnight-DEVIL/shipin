import { NextRequest, NextResponse } from "next/server";

import { withErrorHandler, createShipINError } from "@/utils/errors";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { readAndValidateBody } from "@/lib/validation";
import {
  FEATURE_FLAGS,
  FLAG_CACHE_TTL_MS,
  setRuntimeFlag,
} from "@/lib/featureFlags";
import { z } from "zod";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const toggleSchema = z.object({
  flag: z.enum(FEATURE_FLAGS),
  enabled: z.boolean(),
});

/**
 * POST /api/admin/feature-flags
 *
 * Toggles one flag's runtime switch. `enabled: false` is the emergency kill
 * switch - it takes effect within FLAG_CACHE_TTL_MS on every instance, no
 * deploy needed. `enabled: true` clears the switch so the env default rules
 * again. Every toggle is audited with the actor, flag and outcome.
 */
export const POST = withErrorHandler(async (req: NextRequest) => {
  let admin;
  try {
    admin = await requireAdmin(req);
  } catch (error) {
    const authError = getAdminAuthError(error);
    throw createShipINError(
      authError.error,
      "AUTHORIZATION_ERROR",
      authError.status
    );
  }

  const parsed = await readAndValidateBody(req, toggleSchema);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: "A registered flag name and the enabled state are required.",
        code: "INVALID_REQUEST_BODY",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  const state = await setRuntimeFlag(parsed.data.flag, parsed.data.enabled);

  await recordAdminAudit({
    actorUid: admin.uid,
    actorEmail: admin.email ?? null,
    action: "featureFlag.toggled",
    targetType: "system",
    targetId: parsed.data.flag,
    detail: {
      enabled: state.enabled,
      source: state.source,
    },
  });

  return NextResponse.json(
    {
      flag: state.flag,
      enabled: state.enabled,
      source: state.source,
      effectiveWithinMs: FLAG_CACHE_TTL_MS,
    },
    { status: 200, headers: { ...NO_STORE } }
  );
});
