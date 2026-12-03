/**
 * DPDP Act 2023 s.8(6) + DPDP Rules 2025 r.7 — breach notice templates and
 * the filing clock behind the breach register.
 *
 * Nothing here sends anything. These are pure builders: an operator records a
 * breach, generates the notice it has to give, and records when each filing
 * actually happened. Keeping the text and the clock in one module means the
 * privacy policy's §17 promise and the register cannot describe different
 * procedures.
 *
 * Rule 7 is among the provisions that commence on 13 May 2027 (18 months after
 * the Rules were notified on 13 November 2025). The register tracks the clock
 * from now so the first filing under it is not the first time the process is
 * exercised.
 */

/** r.7(2)(b): detailed report to the Board within 72 hours of becoming aware. */
export const BOARD_DETAILED_REPORT_HOURS = 72;

/** CERT-In direction (28 Apr 2022): cyber incidents within 6 hours of noticing. */
export const CERT_IN_REPORT_HOURS = 6;

export interface BreachNoticeContact {
  name: string;
  email: string;
  phone?: string;
}

/**
 * What the templates need beyond the register fields.
 *
 * The register holds what happened; a Rule 7 notice also has to say what it
 * means for the reader, what was done, and who they can ask. Those are
 * judgement calls, so they are explicit inputs rather than invented defaults.
 */
export interface BreachNoticeInput {
  breachId: string;
  /** Controller's own name, as published in the Privacy Policy. */
  controllerName?: string;
  description: string;
  occurredAt?: Date | null;
  discoveredAt: Date;
  /** r.7(2)(a): the Board notice must state where the breach occurred. */
  locationOfOccurrence?: string | null;
  affectedCategories: string[];
  estimatedAffectedUsers: number;
  /** r.7(1)(b): consequences relevant to the reader. */
  likelyImpact?: string[];
  /** r.7(1)(c): measures implemented or being implemented. */
  mitigationMeasures?: string[];
  /** r.7(1)(d): what the reader can do to protect themselves. */
  safetyMeasures?: string[];
  /** r.7(2)(b)(ii): broad facts, circumstances and reasons. */
  rootCause?: string | null;
  /** r.7(2)(b)(iv): findings about the person who caused the breach. */
  causeFindings?: string | null;
  /** r.7(2)(b)(v): remedial measures to prevent recurrence. */
  remedialMeasures?: string[];
  /** r.7(2)(b)(vi): how many affected principals were intimated. */
  principalNoticesSent?: number | null;
  /** r.7(1)(e): a person able to respond on the controller's behalf. */
  contact?: BreachNoticeContact | null;
}

export interface BreachNoticeDraft {
  subject: string;
  body: string;
  /**
   * Fields the Rule requires that this draft could not fill. A draft with a
   * non-empty list is not ready to send: the body marks the gap explicitly.
   */
  missing: string[];
}

function formatWhen(value: Date | null | undefined): string {
  if (!value || Number.isNaN(value.getTime()))
    return "time not yet established";
  return `${value.toISOString()} (UTC)`;
}

function lines(items: string[] | undefined): string {
  if (!items || items.length === 0) return "- not yet established";
  return items.map((item) => `- ${item}`).join("\n");
}

function contactLines(contact: BreachNoticeContact | undefined | null): string {
  if (!contact) return "Contact not yet assigned.";
  const parts = [`${contact.name}`, contact.email];
  if (contact.phone) parts.push(contact.phone);
  return parts.join(" · ");
}

function controllerName(input: BreachNoticeInput): string {
  return input.controllerName?.trim() || "ShipIN";
}

/**
 * Notice to each affected Data Principal (r.7(1)).
 *
 * "Without delay" is deliberately not turned into a number: the Rule sets no
 * hours for this notice, unlike the Board's detailed report.
 */
export function buildDataPrincipalBreachNotice(
  input: BreachNoticeInput
): BreachNoticeDraft {
  const missing: string[] = [];
  if (!input.description.trim()) missing.push("description");
  if (!input.likelyImpact?.length) missing.push("likely impact");
  if (!input.mitigationMeasures?.length) missing.push("mitigation measures");
  if (!input.safetyMeasures?.length) missing.push("safety measures");
  if (!input.contact?.name) missing.push("contact name");
  if (!input.contact?.email) missing.push("contact email");

  const body = [
    `Subject: Notice of a personal data breach affecting your ${controllerName(input)} account`,
    "",
    "Dear customer,",
    "",
    `We are writing to tell you about a personal data breach that affects your personal data. This notice is given under Section 8(6) of the Digital Personal Data Protection Act, 2023 and Rule 7(1) of the DPDP Rules, 2025.`,
    "",
    "What happened",
    `${input.description.trim()}`,
    `When: the breach occurred ${formatWhen(input.occurredAt)}; we became aware of it on ${formatWhen(input.discoveredAt)}.`,
    `How many people: approximately ${input.estimatedAffectedUsers} data principals are affected.`,
    `Which data: ${input.affectedCategories.length > 0 ? input.affectedCategories.join(", ") : "not yet established"}.`,
    "",
    "What this means for you",
    lines(input.likelyImpact),
    "",
    "What we have done and are doing",
    lines(input.mitigationMeasures),
    "",
    "What you can do",
    lines(input.safetyMeasures),
    "",
    "Who to contact",
    `${contactLines(input.contact)} — this person can answer your questions on our behalf.`,
    "",
    `You do not need to ask us for this notice, and we will not charge you for it.`,
    "",
    `Reference: ${input.breachId}`,
  ].join("\n");

  return {
    subject: `Notice of a personal data breach — ${controllerName(input)}`,
    body,
    missing,
  };
}

/**
 * First intimation to the Data Protection Board (r.7(2)(a)): the description
 * that must go without delay, before the 72-hour report is ready.
 */
export function buildBoardInitialIntimation(
  input: BreachNoticeInput
): BreachNoticeDraft {
  const missing: string[] = [];
  if (!input.description.trim()) missing.push("description");
  if (!input.locationOfOccurrence?.trim())
    missing.push("location of occurrence");
  if (!input.likelyImpact?.length) missing.push("likely impact");

  const body = [
    `To: Data Protection Board of India`,
    `From: ${controllerName(input)}`,
    `Subject: Intimation of a personal data breach — ${input.breachId}`,
    "",
    "This is an initial intimation under Section 8(6) of the Digital Personal Data Protection Act, 2023 and Rule 7(2)(a) of the DPDP Rules, 2025. A detailed report will follow within 72 hours of our becoming aware, or within any longer period the Board allows on a written request.",
    "",
    "Nature of the breach",
    `${input.description.trim()}`,
    "",
    "Extent",
    `Approximately ${input.estimatedAffectedUsers} data principals; categories of personal data: ${
      input.affectedCategories.length > 0
        ? input.affectedCategories.join(", ")
        : "not yet established"
    }.`,
    "",
    "Timing",
    `Occurred ${formatWhen(input.occurredAt)}; became aware ${formatWhen(input.discoveredAt)}.`,
    "",
    "Location of occurrence",
    `${input.locationOfOccurrence?.trim() || "not yet established"}`,
    "",
    "Likely impact",
    lines(input.likelyImpact),
    "",
    `Reference: ${input.breachId}`,
  ].join("\n");

  return {
    subject: `Intimation of a personal data breach — ${input.breachId}`,
    body,
    missing,
  };
}

/**
 * Detailed report to the Board (r.7(2)(b)), due 72 hours after awareness.
 */
export function buildBoardDetailedReport(
  input: BreachNoticeInput
): BreachNoticeDraft {
  const missing: string[] = [];
  if (!input.description.trim()) missing.push("description");
  if (!input.locationOfOccurrence?.trim())
    missing.push("location of occurrence");
  if (!input.likelyImpact?.length) missing.push("likely impact");
  if (!input.rootCause?.trim()) missing.push("root cause");
  if (!input.causeFindings?.trim()) missing.push("cause findings");
  if (!input.mitigationMeasures?.length) missing.push("mitigation measures");
  if (!input.remedialMeasures?.length) missing.push("remedial measures");
  if (
    input.principalNoticesSent === null ||
    input.principalNoticesSent === undefined
  ) {
    missing.push("principal notice count");
  }

  const body = [
    `To: Data Protection Board of India`,
    `From: ${controllerName(input)}`,
    `Subject: Detailed report of a personal data breach — ${input.breachId}`,
    "",
    "This report is given under Section 8(6) of the Digital Personal Data Protection Act, 2023 and Rule 7(2)(b) of the DPDP Rules, 2025. Our initial intimation was given without delay; this report is filed within 72 hours of our becoming aware of the breach.",
    "",
    "(i) Updated and detailed information",
    `${input.description.trim()}`,
    `Occurred ${formatWhen(input.occurredAt)}; became aware ${formatWhen(
      input.discoveredAt
    )}; location: ${input.locationOfOccurrence?.trim() || "not yet established"}.`,
    `Approximately ${input.estimatedAffectedUsers} data principals; categories: ${
      input.affectedCategories.length > 0
        ? input.affectedCategories.join(", ")
        : "not yet established"
    }.`,
    `Likely impact:`,
    lines(input.likelyImpact),
    "",
    "(ii) Broad facts, circumstances and reasons",
    `${input.rootCause?.trim() || "not yet established"}`,
    "",
    "(iii) Measures implemented or proposed to mitigate risk",
    lines(input.mitigationMeasures),
    "",
    "(iv) Findings about the person who caused the breach",
    `${input.causeFindings?.trim() || "not yet established"}`,
    "",
    "(v) Remedial measures to prevent recurrence",
    lines(input.remedialMeasures),
    "",
    "(vi) Report on intimations given to affected Data Principals",
    input.principalNoticesSent === null ||
    input.principalNoticesSent === undefined
      ? "Not yet established."
      : `Each affected Data Principal was intimated without delay through their account or registered contact; ${input.principalNoticesSent} notices were sent.`,
    "",
    `Reference: ${input.breachId}`,
  ].join("\n");

  return {
    subject: `Detailed breach report — ${input.breachId}`,
    body,
    missing,
  };
}

/** One breach's filing timestamps, stored under `dataBreaches/{id}.filing`. */
export interface BreachFilingRecord {
  principalsNotifiedAt?: Date | null;
  boardIntimatedAt?: Date | null;
  boardDetailedReportAt?: Date | null;
  boardExtensionGranted?: boolean;
  certInReportedAt?: Date | null;
  notes?: string | null;
}

export interface BreachFilingDeadlines {
  /** r.7(2)(b): 72 hours after awareness. */
  boardDetailedReportDueAt: Date;
  /** CERT-In direction: 6 hours after noticing the incident. */
  certInReportDueAt: Date;
}

function addHours(from: Date, hours: number): Date {
  return new Date(from.getTime() + hours * 60 * 60 * 1000);
}

export function breachFilingDeadlines(
  discoveredAt: Date
): BreachFilingDeadlines {
  return {
    boardDetailedReportDueAt: addHours(
      discoveredAt,
      BOARD_DETAILED_REPORT_HOURS
    ),
    certInReportDueAt: addHours(discoveredAt, CERT_IN_REPORT_HOURS),
  };
}

export interface BreachFilingStatus {
  boardDetailedReportDueAt: Date;
  principalsNotified: boolean;
  boardIntimated: boolean;
  boardDetailedReportFiled: boolean;
  certInReported: boolean;
  /** Negative once the 72-hour window has passed. */
  hoursUntilBoardReport: number;
  /** False when the Board has allowed a longer period in writing. */
  boardReportOverdue: boolean;
  certInOverdue: boolean;
  complete: boolean;
}

/**
 * Where a breach stands against its filing obligations.
 *
 * `boardReportDueAt` is the stored deadline, so a record keeps the clock it was
 * created with even if this module's constants change later. An extension
 * granted in writing stops the overdue flag but not the countdown figure.
 */
export function breachFilingStatus(params: {
  discoveredAt: Date;
  boardReportDueAt?: Date | null;
  certInReportDueAt?: Date | null;
  filing?: BreachFilingRecord | null;
  /** CERT-In reporting only applies when the breach is a cyber incident. */
  cyberIncident?: boolean;
  now?: Date;
}): BreachFilingStatus {
  const now = params.now ?? new Date();
  const filing = params.filing ?? {};
  const due =
    params.boardReportDueAt ??
    breachFilingDeadlines(params.discoveredAt).boardDetailedReportDueAt;

  const hoursUntilBoardReport =
    Math.round(((due.getTime() - now.getTime()) / (60 * 60 * 1000)) * 10) / 10;
  const boardDetailedReportFiled = Boolean(filing.boardDetailedReportAt);
  const boardExtensionGranted = Boolean(filing.boardExtensionGranted);
  const certInDue =
    params.certInReportDueAt ??
    breachFilingDeadlines(params.discoveredAt).certInReportDueAt;

  return {
    boardDetailedReportDueAt: due,
    principalsNotified: Boolean(filing.principalsNotifiedAt),
    boardIntimated: Boolean(filing.boardIntimatedAt),
    boardDetailedReportFiled,
    certInReported: Boolean(filing.certInReportedAt),
    hoursUntilBoardReport,
    boardReportOverdue:
      !boardDetailedReportFiled &&
      !boardExtensionGranted &&
      hoursUntilBoardReport < 0,
    certInOverdue:
      params.cyberIncident === true &&
      !filing.certInReportedAt &&
      now.getTime() > certInDue.getTime(),
    complete:
      Boolean(filing.principalsNotifiedAt) &&
      Boolean(filing.boardIntimatedAt) &&
      boardDetailedReportFiled,
  };
}
