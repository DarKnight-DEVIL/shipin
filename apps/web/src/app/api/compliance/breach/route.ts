import { NextRequest, NextResponse } from "next/server";
import { withErrorHandler } from "@/utils/errors";
import { requireAdmin } from "@/lib/auth";
import {
  recordBreach,
  updateBreach,
  updateBreachFiling,
  getAllBreaches,
} from "@/lib/compliance/breach";
import { breachFilingStatus } from "@/lib/compliance/breachFiling";
import {
  breachRecordBodySchema,
  breachUpdateBodySchema,
  readAndValidateBody,
} from "@/lib/validation";

export const GET = withErrorHandler(async (request: NextRequest) => {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const breaches = await getAllBreaches(undefined, 100);
  const now = new Date();

  // The register page renders these clocks directly, so they are computed here
  // rather than re-derived in the browser from serialized dates.
  return NextResponse.json({
    success: true,
    breaches: breaches.map((breach) => ({
      ...breach,
      filingStatus: breachFilingStatus({
        discoveredAt: breach.discoveredAt,
        boardReportDueAt: breach.boardReportDueAt,
        certInReportDueAt: breach.certInReportDueAt,
        filing: breach.filing,
        cyberIncident: breach.cyberIncident,
        now,
      }),
    })),
  });
});

export const POST = withErrorHandler(async (request: NextRequest) => {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const parsed = await readAndValidateBody(request, breachRecordBodySchema);

  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error:
          parsed.reason === "parse"
            ? "Invalid JSON body."
            : "Invalid request body.",
        code: "VALIDATION_ERROR",
      },
      { status: 400 }
    );
  }

  const {
    severity,
    description,
    affectedCategories,
    estimatedAffectedUsers,
    cyberIncident,
    discoveredAt,
    containedAt,
    rootCause,
    remediationSteps,
    reportedToBoard,
    reportedToUsers,
  } = parsed.data;

  const breachId = await recordBreach({
    severity,
    description,
    affectedCategories,
    estimatedAffectedUsers,
    cyberIncident: cyberIncident === true,
    discoveredAt: new Date(discoveredAt),
    containedAt: containedAt ? new Date(containedAt) : undefined,
    rootCause,
    remediationSteps,
    reportedToBoard: reportedToBoard === true,
    reportedToUsers: reportedToUsers === true,
  });

  return NextResponse.json(
    {
      success: true,
      breachId,
      message:
        "Breach recorded. Remember: 72-hour notification to Data Protection Board required for high/critical breaches.",
    },
    { status: 201 }
  );
});

export const PATCH = withErrorHandler(async (request: NextRequest) => {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const parsed = await readAndValidateBody(request, breachUpdateBodySchema);

  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error:
          parsed.reason === "parse"
            ? "Invalid JSON body."
            : "Invalid request body.",
        code: "VALIDATION_ERROR",
      },
      { status: 400 }
    );
  }

  const {
    breachId,
    containedAt,
    rootCause,
    remediationSteps,
    cyberIncident,
    reportedToBoard,
    reportedToUsers,
    status,
    filing,
  } = parsed.data;

  const updates: Partial<{
    containedAt: Date;
    rootCause: string;
    remediationSteps: string[];
    cyberIncident: boolean;
    reportedToBoard: boolean;
    reportedToUsers: boolean;
    status: "open" | "contained" | "resolved" | "closed";
  }> = {};

  if (containedAt) updates.containedAt = new Date(containedAt);
  if (rootCause) updates.rootCause = rootCause;
  if (remediationSteps) updates.remediationSteps = remediationSteps;
  if (cyberIncident !== undefined) updates.cyberIncident = cyberIncident;
  if (reportedToBoard !== undefined) updates.reportedToBoard = reportedToBoard;
  if (reportedToUsers !== undefined) updates.reportedToUsers = reportedToUsers;
  if (status) {
    updates.status = status;
  }

  await updateBreach(breachId, updates);

  if (filing) {
    await updateBreachFiling(breachId, {
      principalsNotifiedAt: filing.principalsNotifiedAt
        ? new Date(filing.principalsNotifiedAt)
        : undefined,
      boardIntimatedAt: filing.boardIntimatedAt
        ? new Date(filing.boardIntimatedAt)
        : undefined,
      boardDetailedReportAt: filing.boardDetailedReportAt
        ? new Date(filing.boardDetailedReportAt)
        : undefined,
      boardExtensionGranted: filing.boardExtensionGranted,
      certInReportedAt: filing.certInReportedAt
        ? new Date(filing.certInReportedAt)
        : undefined,
      notes: filing.notes,
    });
  }

  return NextResponse.json({
    success: true,
    message: "Breach record updated",
  });
});
