/**
 * Rule 7 notice templates and the filing clock.
 *
 * The assertions are about statutory content, not prose: each Rule 7 item must
 * be present, and a draft with an unfilled required field must say so instead
 * of looking ready to send.
 */
import { describe, it, expect } from "vitest";

import {
  BOARD_DETAILED_REPORT_HOURS,
  CERT_IN_REPORT_HOURS,
  breachFilingDeadlines,
  breachFilingStatus,
  buildBoardDetailedReport,
  buildBoardInitialIntimation,
  buildDataPrincipalBreachNotice,
  type BreachNoticeInput,
} from "./breachFiling";

const discoveredAt = new Date("2026-03-01T06:00:00.000Z");

function completeInput(
  overrides: Partial<BreachNoticeInput> = {}
): BreachNoticeInput {
  return {
    breachId: "breach-1",
    description: "A public-read bucket exposed inspection photos.",
    occurredAt: new Date("2026-02-28T22:00:00.000Z"),
    discoveredAt,
    locationOfOccurrence: "Cloudflare R2, APAC bucket",
    affectedCategories: ["shipping", "support"],
    estimatedAffectedUsers: 42,
    likelyImpact: ["Photos and delivery addresses could be viewed"],
    mitigationMeasures: ["Bucket made private", "Keys rotated"],
    safetyMeasures: ["Watch for unexpected contact about your delivery"],
    rootCause: "The bucket policy was overwritten during a deployment",
    causeFindings: "No evidence of deliberate access; no identified person",
    remedialMeasures: ["Policy is now managed in code and tested"],
    principalNoticesSent: 42,
    contact: {
      name: "Compliance lead",
      email: "privacy@shipin.example",
      phone: "+91 00000 00000",
    },
    ...overrides,
  };
}

describe("buildDataPrincipalBreachNotice", () => {
  it("covers every Rule 7(1) item and cites the provision", () => {
    const draft = buildDataPrincipalBreachNotice(completeInput());

    expect(draft.missing).toEqual([]);
    expect(draft.body).toContain("Section 8(6)");
    expect(draft.body).toContain("Rule 7(1)");
    expect(draft.body).toContain("A public-read bucket");
    expect(draft.body).toContain("Photos and delivery addresses could be viewed");
    expect(draft.body).toContain("Bucket made private");
    expect(draft.body).toContain("Watch for unexpected contact");
    expect(draft.body).toContain("privacy@shipin.example");
    expect(draft.body).toContain("approximately 42 data principals");
  });

  it("lists every unfilled required field", () => {
    const draft = buildDataPrincipalBreachNotice(
      completeInput({
        likelyImpact: [],
        mitigationMeasures: undefined,
        safetyMeasures: [],
        contact: null,
      })
    );

    expect(draft.missing).toEqual([
      "likely impact",
      "mitigation measures",
      "safety measures",
      "contact name",
      "contact email",
    ]);
    expect(draft.body).toContain("not yet established");
  });
});

describe("buildBoardInitialIntimation", () => {
  it("states nature, extent, timing, location and impact", () => {
    const draft = buildBoardInitialIntimation(completeInput());

    expect(draft.missing).toEqual([]);
    expect(draft.body).toContain("Rule 7(2)(a)");
    expect(draft.body).toContain("Cloudflare R2, APAC bucket");
    expect(draft.body).toContain("2026-03-01T06:00:00.000Z");
    expect(draft.body).toContain("Approximately 42 data principals");
    expect(draft.body).toContain("within 72 hours");
  });

  it("flags a missing location of occurrence", () => {
    const draft = buildBoardInitialIntimation(
      completeInput({ locationOfOccurrence: null })
    );

    expect(draft.missing).toContain("location of occurrence");
  });
});

describe("buildBoardDetailedReport", () => {
  it("covers all six Rule 7(2)(b) heads", () => {
    const draft = buildBoardDetailedReport(completeInput());

    expect(draft.missing).toEqual([]);
    expect(draft.body).toContain("Rule 7(2)(b)");
    for (const head of ["(i)", "(ii)", "(iii)", "(iv)", "(v)", "(vi)"]) {
      expect(draft.body).toContain(head);
    }
    expect(draft.body).toContain("42 notices were sent");
  });

  it("will not look complete without the cause findings", () => {
    const draft = buildBoardDetailedReport(
      completeInput({ causeFindings: null, principalNoticesSent: null })
    );

    expect(draft.missing).toEqual([
      "cause findings",
      "principal notice count",
    ]);
  });
});

describe("breachFilingDeadlines", () => {
  it("sets the 72-hour and 6-hour clocks from awareness", () => {
    const deadlines = breachFilingDeadlines(discoveredAt);

    expect(deadlines.boardDetailedReportDueAt.toISOString()).toBe(
      "2026-03-04T06:00:00.000Z"
    );
    expect(deadlines.certInReportDueAt.toISOString()).toBe(
      "2026-03-01T12:00:00.000Z"
    );
    expect(BOARD_DETAILED_REPORT_HOURS).toBe(72);
    expect(CERT_IN_REPORT_HOURS).toBe(6);
  });
});

describe("breachFilingStatus", () => {
  const record = {
    discoveredAt,
    boardReportDueAt: new Date("2026-03-04T06:00:00.000Z"),
  };

  it("shows an outstanding report and the hours left", () => {
    const status = breachFilingStatus({
      ...record,
      now: new Date("2026-03-02T06:00:00.000Z"),
    });

    expect(status.principalsNotified).toBe(false);
    expect(status.boardDetailedReportFiled).toBe(false);
    expect(status.boardReportOverdue).toBe(false);
    expect(status.hoursUntilBoardReport).toBe(48);
    expect(status.complete).toBe(false);
  });

  it("flags an overdue board report after 72 hours", () => {
    const status = breachFilingStatus({
      ...record,
      filing: { principalsNotifiedAt: discoveredAt },
      now: new Date("2026-03-04T07:00:00.000Z"),
    });

    expect(status.boardReportOverdue).toBe(true);
    expect(status.hoursUntilBoardReport).toBe(-1);
  });

  it("does not flag overdue when the Board granted an extension", () => {
    const status = breachFilingStatus({
      ...record,
      filing: { boardExtensionGranted: true },
      now: new Date("2026-03-05T00:00:00.000Z"),
    });

    expect(status.boardReportOverdue).toBe(false);
    expect(status.hoursUntilBoardReport).toBeLessThan(0);
  });

  it("is complete once both Board filings and the principal notice are recorded", () => {
    const status = breachFilingStatus({
      ...record,
      filing: {
        principalsNotifiedAt: discoveredAt,
        boardIntimatedAt: discoveredAt,
        boardDetailedReportAt: new Date("2026-03-03T00:00:00.000Z"),
        certInReportedAt: discoveredAt,
      },
      now: new Date("2026-03-03T01:00:00.000Z"),
    });

    expect(status.complete).toBe(true);
    expect(status.boardReportOverdue).toBe(false);
    expect(status.certInReported).toBe(true);
  });

  it("uses the CERT-In deadline stored on the record, not a fresh one", () => {
    const status = breachFilingStatus({
      ...record,
      cyberIncident: true,
      certInReportDueAt: new Date("2026-03-05T00:00:00.000Z"),
      now: new Date("2026-03-01T18:00:00.000Z"),
    });

    expect(status.certInOverdue).toBe(false);
  });

  it("rounds the hours remaining to one decimal", () => {
    const status = breachFilingStatus({
      ...record,
      now: new Date("2026-03-02T06:03:36.000Z"),
    });

    expect(status.hoursUntilBoardReport).toBe(47.9);
  });

  it("flags a missed CERT-In window for a cyber incident", () => {
    const status = breachFilingStatus({
      ...record,
      cyberIncident: true,
      now: new Date("2026-03-01T18:00:00.000Z"),
    });

    expect(status.certInOverdue).toBe(true);
  });

  it("never flags CERT-In for a breach that is not a cyber incident", () => {
    const status = breachFilingStatus({
      ...record,
      cyberIncident: false,
      now: new Date("2026-03-05T00:00:00.000Z"),
    });

    expect(status.certInOverdue).toBe(false);
  });
});

describe("unfilled Rule 7 fields", () => {
  it("marks the individual notice incomplete when the description is blank", () => {
    const draft = buildDataPrincipalBreachNotice(
      completeInput({ description: "   " })
    );

    expect(draft.missing).toContain("description");
  });

  it("shows an unknown time when the dates are absent or unparseable", () => {
    const draft = buildDataPrincipalBreachNotice(
      completeInput({
        occurredAt: null,
        discoveredAt: new Date("not-a-date"),
      })
    );

    expect(draft.body).toContain("time not yet established");
  });

  it("marks the Board intimation incomplete without description or impact", () => {
    const draft = buildBoardInitialIntimation(
      completeInput({ description: "", likelyImpact: [] })
    );

    expect(draft.missing).toEqual(["description", "likely impact"]);
  });

  it("marks the detailed report incomplete without every core head", () => {
    const draft = buildBoardDetailedReport(
      completeInput({
        description: " ",
        locationOfOccurrence: null,
        likelyImpact: [],
        rootCause: null,
      })
    );

    expect(draft.missing).toEqual([
      "description",
      "location of occurrence",
      "likely impact",
      "root cause",
    ]);
  });
});
