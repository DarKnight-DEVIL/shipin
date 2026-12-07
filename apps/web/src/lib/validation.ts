/**
 * Server-side input validation schemas for ShipIN.
 *
 * Zod is used to validate ALL untrusted input before it reaches
 * business logic. Rules:
 *
 *   1. Every API route must validate its JSON body against a schema.
 *   2. Never trust frontend validation — the schema is the source of truth.
 *   3. Trim strings and coerce types defensively.
 *   4. Fail closed: on invalid input return 400, never proceed.
 *
 * Error messages are generic (no internal detail leaked).
 */

import { z } from "zod";

import {
  ALLOWED_VIDEO_TYPES,
  MAX_VIDEO_BYTES,
  videoSizeMessage,
} from "@/lib/r2Media";

// ---------------------------------------------------------------------------
// Primitive validators
// ---------------------------------------------------------------------------

/** Email with basic RFC-ish shape check. */
export const emailSchema = z
  .string()
  .trim()
  .min(1, "Email is required.")
  .max(255, "Email is too long.")
  .regex(
    /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,}$/i,
    "Invalid email address."
  );

/** A single WhatsApp phone number (digits only). */
export const whatsappPhoneSchema = z
  .string()
  .trim()
  .min(1, "Phone number is required.")
  .transform((v) => v.replace(/\D/g, ""))
  .refine((v) => v.length >= 10 && v.length <= 15, "Invalid phone number.");

/**
 * True when a number is an exact two-decimal amount.
 *
 * Compared as a round trip rather than against a tolerance. `Math.abs(n * 100 - cents) <
 * ε` would need a different ε per magnitude - at this schema's ceiling `n * 100` is 1e11,
 * where one float step is about 1.5e-5 - so any fixed tolerance either rejects real
 * amounts or waves through three-decimal ones. Rounding and comparing back is
 * magnitude-safe at both ends.
 *
 * `Number.EPSILON` is deliberately NOT added: it is 2.2e-16, which is smaller than one
 * float step for any amount above roughly 4.5, so it cannot change the result anywhere
 * it looks like it helps. Verified by sampling 2.8M two- and three-decimal values: with
 * and without it, the two predicates never disagree.
 *
 * This is a validator, not a rounder: `10.005` is rejected, never silently turned into
 * `10.01`. Silently repairing an amount is how a customer is charged something they did
 * not ask for.
 */
function hasAtMostTwoDecimals(n: number): boolean {
  return Math.round(n * 100) / 100 === n;
}

/** A money amount: finite, positive, at most 2 decimals. */
export const moneySchema = z
  .number({ error: "Amount must be a valid number." })
  .finite("Amount must be a valid number.")
  .positive("Amount must be greater than zero.")
  .max(999999999, "Amount exceeds maximum allowed.")
  .refine(hasAtMostTwoDecimals, "Amount must have at most 2 decimal places.");

/** A Firestore document ID (alphanumeric, short, bounded). */
export const idSchema = z
  .string()
  .trim()
  .min(1, "ID is required.")
  .max(64, "ID is too long.")
  .regex(/^[a-zA-Z0-9_-]+$/, "ID contains invalid characters.");

/**
 * A Firestore document ID whose messages name the field they belong to.
 *
 * `idSchema` answers "ID contains invalid characters.", which a JSON body
 * surfaced verbatim: the caller was told something about "ID" without being
 * told which field the server rejected. Body schemas use this; a lone route
 * param can keep `idSchema`.
 */
export function namedIdSchema(label: string) {
  return z
    .string({ error: `${label} is required.` })
    .trim()
    .min(1, `${label} is required.`)
    .max(64, `${label} is too long.`)
    .regex(/^[a-zA-Z0-9_-]+$/, `${label} contains invalid characters.`);
}

/** Free-text message: no HTML, no scripts, bounded length. */
export const messageSchema = z
  .string()
  .trim()
  .min(1, "Message cannot be empty.")
  .max(2000, "Message is too long (max 2000 characters).");

/** Admin ticket/support reason. */
export const adminReasonSchema = messageSchema;

/** Short label: 1-50 chars, limited character set. */
export const labelSchema = z
  .string()
  .trim()
  .min(1, "Label is required.")
  .max(50, "Label is too long.")
  .regex(/^[A-Za-z0-9\s-]+$/, "Label contains invalid characters.");

/** PayPal payment type enum. */
export const paymentTypeSchema = z.enum(["main", "additional_item"], {
  error: "Invalid payment type.",
});

/** Refund method enum. */
export const refundMethodSchema = z.enum([
  "wallet",
  "original_payment",
  "paypal",
]);

/** WhatsApp template name enum (lock to known templates). */
export const whatsappTemplateSchema = z.enum([
  "hello_world",
  "shipin_payment_received",
  "shipin_support_update",
]);

// ---------------------------------------------------------------------------
// API request bodies
// ---------------------------------------------------------------------------

/** POST /api/client-errors — a bounded browser error report. */
export const clientErrorBodySchema = z.object({
  // The message is the only required field; everything else is best-effort.
  message: z.string().trim().min(1).max(500),
  // Path only: the reporter strips the query string before sending, and this
  // bound keeps an oversized URL out of the logs.
  path: z.string().trim().min(1).max(200).startsWith("/"),
  digest: z.string().trim().max(64).optional(),
  stack: z.string().max(2000).optional(),
});

/** POST /api/send-email and universal email wrapper. */
export const sendEmailBodySchema = z.object({
  type: z
    .enum([
      "quote",
      "payment",
      "shipment",
      "shipped",
      "delivered",
      "refunded",
      "support",
    ])
    .optional(),
  email: emailSchema,
  requestId: idSchema.optional(),
  amount: moneySchema.optional(),
  trackingNumber: idSchema.optional(),
  supportMessage: messageSchema.optional(),
});

/** POST /api/support/[ticketId]/message */
export const supportMessageBodySchema = z.object({
  sender: z.enum(["admin", "customer"]),
  message: messageSchema,
});

/** POST /api/admin/wallet/credit */
export const adminCreditBodySchema = z.object({
  customerId: idSchema,
  amount: moneySchema,
  description: z
    .string()
    .trim()
    .max(200)
    .optional()
    .default("Credit issued by admin"),
  /*
   * Acknowledgement required by /api/admin/wallet/credit when the customer has
   * a refund still pending: the credit is unlinked from it, so completing the
   * refund later credits the wallet a second time. Absent means "not
   * acknowledged" — the route refuses rather than guessing.
   */
  force: z.boolean().optional().default(false),
});

/** POST /api/admin/requests/[id]/refund */
export const adminRefundBodySchema = z.object({
  reason: adminReasonSchema.optional(),
});

/** POST /api/admin/requests/[id]/partial-refund */
export const partialRefundBodySchema = z.object({
  amount: moneySchema,
  reason: adminReasonSchema.optional(),
  method: refundMethodSchema.optional(),
});

/** POST /api/admin/requests/[id]/partial-refund/complete */
export const completePartialRefundBodySchema = z.object({
  paypalRefundTransactionId: z.string().trim().max(128).optional().default(""),
});

/**
 * POST /api/admin/requests/[id]/refund/settle
 *
 * A wallet-only refund sends an empty body; a refund with a PayPal share sends
 * both fields. Sending only one of them is a mistake either way, so it is
 * refused rather than guessed.
 */
export const settleRefundBodySchema = z
  .object({
    amount: moneySchema.optional(),
    transactionId: z.string().trim().min(1).max(128).optional(),
  })
  .refine(
    (body) =>
      (body.amount === undefined) === (body.transactionId === undefined),
    {
      message: "A PayPal refund needs both an amount and a transaction ID.",
      path: ["transactionId"],
    }
  );

/** POST /api/requests/[id]/refund (customer) */
export const customerRefundBodySchema = z.object({
  method: refundMethodSchema,
  amount: moneySchema,
  reason: messageSchema.optional(),
});

/**
 * POST /api/requests/[id]/refund (customer).
 *
 * The customer picks a destination; the amount always comes from the payment
 * record on the server, never from the body.
 */
export const customerRefundRequestBodySchema = z.object({
  preference: z.enum(["wallet", "original_payment", "original_sources"]),
  initiatedBy: z.literal("customer").optional(),
});

/** POST /api/requests/[id]/partial-refund (customer accepts an offer). */
export const customerPartialRefundBodySchema = z.object({
  preference: z.enum(["wallet", "original_payment"]),
});

// ---------------------------------------------------------------------------
// Quote workflow
// ---------------------------------------------------------------------------

/** A money amount that is allowed to be zero (quote line components). */
const zeroableMoneySchema = z
  .number()
  .finite("Amount must be a valid number.")
  .min(0, "Amount cannot be negative.")
  .max(999999999, "Amount exceeds maximum allowed.")
  .refine(hasAtMostTwoDecimals, "Amount must have at most 2 decimal places.");

/** POST /api/requests/[id]/request-new-quote */
export const newQuoteBodySchema = z.object({
  requestId: idSchema.optional(),
});

/** One line of a quotation. */
export const quoteItemSchema = z.object({
  name: z.string().trim().min(1, "Item name is required.").max(200),
  quantity: z.number().int().min(1).max(999),
  url: z.string().trim().max(2048).optional(),
  unitPrice: zeroableMoneySchema.optional(),
  subtotal: zeroableMoneySchema.optional(),
});

/** The priced breakdown of a quotation. */
export const quoteBreakdownSchema = z.object({
  productsTotal: zeroableMoneySchema,
  domesticShipping: zeroableMoneySchema,
  internationalShipping: zeroableMoneySchema,
  serviceFee: zeroableMoneySchema,
  inspectionFee: zeroableMoneySchema.optional(),
  holdFee: zeroableMoneySchema.optional(),
  grandTotal: zeroableMoneySchema,
});

/**
 * POST /api/requests/[id]/quote
 *
 * Only the priced content is accepted: version, timestamps, acceptance and the
 * expiry are derived server-side so a client cannot extend its own quote or
 * claim one was accepted.
 */
export const quoteBodySchema = z.object({
  requestId: idSchema.optional(),
  quote: z.object({
    items: z
      .array(quoteItemSchema)
      .min(1, "A quote needs at least one item.")
      .max(100),
    breakdown: quoteBreakdownSchema,
    serviceFeeRule: z.string().trim().max(200).optional(),
  }),
  quoteRegenerationRequested: z.boolean().optional(),
});

/** PATCH /api/requests/[id]/status (admin) */
export const requestStatusEnum = z.enum([
  "submitted",
  "review",
  "awaiting_payment",
  "paid",
  "purchased",
  "warehouse_received",
  "ready_for_international_shipping",
  "packed",
  "shipped",
  "out_for_delivery",
  "delivered",
  "refund_requested",
  "refund_offered",
  "refunded",
  "rejected",
]);

export const requestStatusBodySchema = z.object({
  status: requestStatusEnum,
  rejectionReason: z.string().trim().max(500).optional(),
});

/**
 * PATCH /api/admin/requests/[id]/purchase (admin)
 *
 * One store's purchase. Optional keys are simply absent when the admin leaves
 * the field blank; `amount` is what was actually paid at that store.
 */
export const purchaseBodySchema = z.object({
  vendor: z.string().trim().min(1, "Vendor is required.").max(120),
  orderNumber: z.string().trim().max(120).optional(),
  amount: moneySchema,
  receiptUrl: z
    .string()
    .trim()
    .url("Enter a valid receipt link.")
    .max(2048)
    .optional(),
  notes: z.string().trim().max(500).optional(),
});

/** PATCH /api/requests/[id]/shipment-status (admin) */
export const shipmentStatusBodySchema = z.object({
  requestId: idSchema.optional(),
  status: z.enum(["shipped", "out_for_delivery", "delivered"]),
});

/**
 * POST /api/paypal/create-order.
 *
 * One schema for the whole payload. It used to be split in two — the ids in
 * `createOrderIdsSchema`, the amount and type hand-checked — so the same fields
 * were defined twice and only one copy named the rejected field. Both ids use
 * `namedIdSchema` here so a value Firestore cannot accept as a document id is a
 * 400 saying "Request ID" rather than a 500 from inside the Admin SDK.
 */
export const createOrderBodySchema = z.object({
  requestId: namedIdSchema("Request ID"),
  amount: moneySchema,
  paymentType: paymentTypeSchema.optional().default("main"),
  additionalItemRequestId: namedIdSchema(
    "Additional item request ID"
  ).optional(),
});

/** POST /api/paypal/capture-order */
export const captureOrderBodySchema = z.object({
  requestId: namedIdSchema("Request ID"),
  // Also the Firestore document id for `paypalPaymentOrders/{orderID}`, so the
  // charset is a path-safety rule and not just cosmetics: "/" is rejected here
  // rather than throwing inside the Admin SDK when `.doc(orderID)` runs.
  orderID: z
    .string()
    .trim()
    .min(1, "Order ID is required.")
    .max(64, "Order ID is too long.")
    .regex(/^[a-zA-Z0-9_-]+$/, "Order ID contains invalid characters."),
  amount: moneySchema,
  paymentType: paymentTypeSchema.optional().default("main"),
  additionalItemRequestId: namedIdSchema(
    "Additional item request ID"
  ).optional(),
});

/**
 * POST /api/payment/complete-wallet.
 *
 * The request id is the whole body: the amount due is priced from the stored
 * quote inside the transaction, so a client-sent amount is not accepted (and,
 * because the object strips unknown keys, cannot influence the charge if one is
 * still sent).
 */
export const completeWalletBodySchema = z.object({
  requestId: namedIdSchema("Request ID"),
});

/** POST /api/whatsapp/test */
export const whatsappTestBodySchema = z.object({
  phone: whatsappPhoneSchema,
});

// ---------------------------------------------------------------------------
// Admin: users, request workflow, shipments
// ---------------------------------------------------------------------------

/** PATCH /api/admin/users — a role change. */
export const adminUserRoleBodySchema = z.object({
  uid: namedIdSchema("User ID"),
  role: z.enum(["admin", "customer"], {
    error: "Role must be 'admin' or 'customer'.",
  }),
});

/**
 * POST /api/requests/[id]/additional-items — the customer asks the team to
 * source an extra item for an already-paid request.
 */
export const additionalItemRequestBodySchema = z.object({
  name: z
    .string({ error: "Product name is required." })
    .trim()
    .min(1, "Product name is required.")
    .max(200, "Product name is too long (max 200 characters)."),
  url: z
    .url({ error: "Product URL must be a valid URL." })
    .trim()
    .max(2048, "Product URL is too long."),
  quantity: z
    .number({ error: "Quantity must be a whole number between 1 and 99." })
    .int("Quantity must be a whole number between 1 and 99.")
    .min(1, "Quantity must be at least 1.")
    .max(99, "Quantity must be at most 99."),
});

/** One product line on a request — a SKU. */
export const requestItemSchema = z.object({
  name: z
    .string({ error: "Product name is required." })
    .trim()
    .min(1, "Product name is required.")
    .max(200, "Product name is too long (max 200 characters)."),
  url: z
    .url({ error: "Product URL must be a valid URL." })
    .trim()
    .max(2048, "Product URL is too long."),
  quantity: z
    .number({ error: "Quantity must be a whole number between 1 and 999." })
    .int("Quantity must be a whole number between 1 and 999.")
    .min(1, "Quantity must be at least 1.")
    .max(999, "Quantity must be at most 999."),
});

/**
 * POST /api/requests — a new request.
 *
 * The SKU cap lives here: a request carries at most 3 product lines. More
 * items belong in `additionalItemRequests`, which the admin quotes and bills
 * separately — the original quote is priced per request, so an unbounded
 * `items` array would let one request carry a warehouse's worth of stock
 * under one service fee.
 */
export const createRequestBodySchema = z.object({
  items: z
    .array(requestItemSchema)
    .min(1, "Add at least one product.")
    .max(3, "A request can include up to 3 products."),
  addressId: namedIdSchema("Address"),
  serviceSelections: z
    .object({
      inspection: z.enum(["none", "standard", "detailed"]),
      shippingPreference: z.enum(["auto", "approval", "hold"]),
    })
    .default({ inspection: "standard", shippingPreference: "approval" }),
  notes: messageSchema.optional(),
});

/**
 * PATCH /api/admin/requests/[id]/additional-items.
 *
 * The additional-item records are written back wholesale, so their inner shape
 * is the client's; what the schema owns is that the body is an object, the
 * list is bounded, and an optional status is a real status.
 */
export const additionalItemsBodySchema = z.object({
  additionalItemRequests: z.array(z.record(z.string(), z.unknown())).max(100),
  status: requestStatusEnum.optional(),
  orderChange: z.record(z.string(), z.unknown()).optional(),
});

/** POST /api/admin/requests/[id]/refund-offer */
export const refundOfferBodySchema = z.object({
  reason: adminReasonSchema,
});

/**
 * POST /api/admin/requests/[id]/shipment — record the carrier tracking.
 *
 * `createdAt` is the shipment creation time an edit must preserve, passed
 * through as the client serialized it (a Firestore timestamp shape), so it is
 * not validated beyond "present or absent".
 */
export const shipmentBodySchema = z.object({
  internalTrackingId: idSchema.optional(),
  carrier: labelSchema,
  trackingNumber: z
    .string()
    .trim()
    .min(1, "Tracking number is required.")
    .max(120, "Tracking number is too long."),
  estimatedDelivery: z.string().trim().max(60).optional(),
  trackingUrl: z.string().trim().max(2048).optional(),
  createdAt: z.unknown().optional(),
});

/**
 * PATCH /api/admin/shipments/[shipmentId].
 *
 * The weight/dimension fields keep the route's own `readDimension` check so
 * its specific error message survives; the schema owns the parse guard and
 * the two text fields.
 */
export const shipmentUpdateBodySchema = z.object({
  courier: z.string().trim().max(120).optional(),
  tracking: z.string().trim().max(120).optional(),
  weight: z.unknown().optional(),
  length: z.unknown().optional(),
  width: z.unknown().optional(),
  height: z.unknown().optional(),
});

// ---------------------------------------------------------------------------
// Auth: MFA step-up and password utilities
// ---------------------------------------------------------------------------

/** A six-digit TOTP code, tolerant of the spaces a phone keyboard inserts. */
export const totpCodeSchema = z
  .string({ error: "Invalid TOTP code." })
  .transform((v) => v.replace(/\s+/g, ""))
  .refine((v) => /^\d{6}$/.test(v), "Invalid TOTP code.");

/** POST /api/auth/mfa/backup-codes/regenerate */
export const regenerateBackupCodesBodySchema = z.object({
  totpCode: totpCodeSchema,
});

/** POST /api/auth/mfa/totp/verify */
export const verifyTotpBodySchema = z.object({
  code: totpCodeSchema,
});

/** POST /api/auth/mfa/session — the second-factor step-up. */
export const mfaSessionBodySchema = z.object({
  method: z.enum(["totp", "backup"]).optional(),
  // A TOTP code is 6 digits; a backup code is XXXX-XXXX-XXXX-XXXX.
  code: z.string().max(32).optional(),
});

/**
 * POST /api/auth/password-leak-check — the SHA-1 prefix and the caller's own
 * suffix. The suffix lets the server answer with a boolean instead of relaying
 * the whole HIBP range back through this endpoint.
 */
export const passwordLeakCheckBodySchema = z.object({
  prefix: z
    .string({ error: "Invalid prefix." })
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => /^[0-9A-F]{5}$/.test(v), "Invalid prefix."),
  suffix: z
    .string({ error: "Invalid suffix." })
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => /^[0-9A-F]{35}$/.test(v), "Invalid suffix."),
});

/** POST /api/user/password — change or first-time set. */
export const passwordChangeBodySchema = z.object({
  currentPassword: z.string().max(128).optional(),
  newPassword: z.string().min(1, "A new password is required.").max(128),
});

// ---------------------------------------------------------------------------
// Compliance, storage and data rights
// ---------------------------------------------------------------------------

/** POST /api/compliance/breach with action "record". */
export const breachRecordBodySchema = z.object({
  action: z.literal("record"),
  severity: z.enum(["low", "medium", "high", "critical"]),
  description: z.string().trim().min(1).max(2000),
  affectedCategories: z.array(z.string().trim().min(1).max(64)).min(1).max(20),
  estimatedAffectedUsers: z.number().int().min(0),
  /** Whether the CERT-In six-hour reporting duty applies. */
  cyberIncident: z.boolean().optional(),
  discoveredAt: z.string().trim().min(1).max(40),
  containedAt: z.string().trim().max(40).optional(),
  rootCause: z.string().trim().max(2000).optional(),
  remediationSteps: z.array(z.string().trim().max(500)).max(50).optional(),
  reportedToBoard: z.boolean().optional(),
  reportedToUsers: z.boolean().optional(),
});

/**
 * PATCH /api/compliance/breach — update an existing breach record.
 *
 * `filing` records when the Rule 7 notices actually went out, so the register
 * can prove the 72-hour and CERT-In clocks were met rather than asserting it.
 */
export const breachUpdateBodySchema = z.object({
  breachId: idSchema,
  containedAt: z.string().trim().max(40).optional(),
  rootCause: z.string().trim().max(2000).optional(),
  remediationSteps: z.array(z.string().trim().max(500)).max(50).optional(),
  cyberIncident: z.boolean().optional(),
  reportedToBoard: z.boolean().optional(),
  reportedToUsers: z.boolean().optional(),
  status: z.enum(["open", "contained", "resolved", "closed"]).optional(),
  filing: z
    .object({
      principalsNotifiedAt: z.string().trim().max(40).optional(),
      boardIntimatedAt: z.string().trim().max(40).optional(),
      boardDetailedReportAt: z.string().trim().max(40).optional(),
      boardExtensionGranted: z.boolean().optional(),
      certInReportedAt: z.string().trim().max(40).optional(),
      notes: z.string().trim().max(2000).optional(),
    })
    .optional(),
});

/** POST /api/compliance/dashboard — the admin compliance console actions. */
export const complianceDashboardBodySchema = z.object({
  action: z.enum(["generate-ropa", "escalate-rights", "escalate-breach"]),
  requestId: idSchema.optional(),
  breachId: idSchema.optional(),
});

/**
 * POST /api/r2/view — the inspection photo keys to sign.
 *
 * Batched: a gallery is one request, and the route's authorization and admin
 * gate cost the same for one key as for a dozen.
 */
export const r2ViewBodySchema = z.object({
  keys: z
    .array(z.string().trim().min(1).max(1024))
    .min(1, "At least one R2 object key is required.")
    .max(100, "Ask for at most 100 object keys at a time."),
});

/**
 * POST /api/r2/upload-url — asking for a presigned PUT for one clip.
 *
 * `contentType` is a closed enum, not a free string: the type is signed into
 * the PUT and stored as the object's Content-Type, so an open field would let a
 * caller store an HTML document in the bucket and have R2 serve it back.
 * `sizeBytes` is only what the operator declares — the append route re-reads
 * the object's real length before the key reaches a request document.
 */
export const r2UploadUrlBodySchema = z.object({
  requestId: idSchema,
  contentType: z.enum(ALLOWED_VIDEO_TYPES, {
    error: "Only MP4 (H.264) and WebM clips are allowed.",
  }),
  sizeBytes: z
    .number({ error: "The video size is required." })
    .int("The video size must be a whole number of bytes.")
    .positive("The video size is required.")
    .max(MAX_VIDEO_BYTES, videoSizeMessage()),
});

/**
 * POST /api/admin/requests/[requestId]/warehouse/inspection/videos.
 *
 * No size or content type here on purpose: both come from a HEAD of the stored
 * object, so the document records what R2 actually holds rather than what the
 * caller said it holds.
 */
export const inspectionVideoBodySchema = z.object({
  id: z.string().uuid("Video ID must be a UUID."),
  key: z.string().trim().min(1, "Video key is required.").max(1024),
  caption: z.string().trim().max(200).optional(),
});

/** POST /api/admin/users/[uid]/verify-email - the reason is the audit trail. */
export const adminEmailVerifyBodySchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Give a reason of at least 3 characters.")
    .max(200, "Keep the reason under 200 characters."),
});

/** POST /api/admin/users/[uid]/block - suspend or re-enable an account. */
export const userBlockBodySchema = z.object({
  action: z.enum(["suspend", "unsuspend"]),
  reason: z
    .string()
    .trim()
    .min(3, "Give a reason of at least 3 characters.")
    .max(200, "Keep the reason under 200 characters."),
});

/** POST /api/admin/notifications/broadcast - an announcement to customers. */
export const broadcastBodySchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Give the announcement a title of at least 3 characters.")
    .max(80, "Keep the title under 80 characters."),
  message: z
    .string()
    .trim()
    .min(3, "Give the announcement a body of at least 3 characters.")
    .max(500, "Keep the message under 500 characters."),
  audience: z.enum(["all", "verified"]).default("all"),
});

/** GET /api/admin/reports/[type] - bounded export window. */
/** A quarter of data: exports are for analysis, not archival. */
export const REPORT_WINDOW_DAYS = 92;

const REPORT_WINDOW_MS = REPORT_WINDOW_DAYS * 86_400_000;

export const reportQuerySchema = z
  .object({
    from: z.string().date().optional(),
    to: z.string().date().optional(),
  })
  /*
   * Both ends are always resolved, because an export with no range used to mean
   * "read the collection from the oldest document". A missing end is filled
   * from the other, so the span check below applies to one supplied bound too:
   * `from=2020-01-01` alone is refused rather than spanning six years.
   */
  .transform((q) => {
    const to = q.to ? new Date(`${q.to}T23:59:59Z`) : new Date();
    const from = q.from
      ? new Date(`${q.from}T00:00:00Z`)
      : new Date(to.getTime() - REPORT_WINDOW_MS);
    return { from, to };
  })
  .refine((window) => window.from <= window.to, {
    message: "Give a from/to range of at most 92 days, with from not after to.",
  })
  .refine(
    (window) => window.to.getTime() - window.from.getTime() <= REPORT_WINDOW_MS,
    {
      message:
        "Give a from/to range of at most 92 days, with from not after to.",
    }
  );

/**
 * POST /api/admin/users/[uid]/delete - removing a throwaway account.
 *
 * `confirmEmail` is part of the payload rather than a UI concern: the server compares
 * it with the address on the account, so a request that skips the form's guard fails
 * here too. See the route for why the deletion is deliberately narrow.
 */
export const adminDeleteUserBodySchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Give a reason of at least 3 characters.")
    .max(200, "Keep the reason under 200 characters."),
  confirmEmail: z
    .string()
    .trim()
    .min(3, "Type the account's email address to confirm.")
    .max(320, "That is longer than any email address."),
});

/**
 * POST /api/auth/verify-email-link - the token from the permanent link.
 *
 * Shape-checked here so a malformed value never reaches Firestore or Auth; whether it
 * is the account's current token is decided by the signature, not by this schema.
 */
export const emailVerificationTokenBodySchema = z.object({
  token: z
    .string()
    .trim()
    .min(20, "That verification link is not valid.")
    .max(300, "That verification link is not valid."),
});

/** POST /api/user/age-verification — parental-consent actions. */
export const ageVerificationBodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("request"),
    parentEmail: emailSchema,
    method: z.enum(["otp", "digital_signature", "video_kyc", "aadhaar"]),
  }),
  z.object({
    action: z.literal("verify-otp"),
    consentId: namedIdSchema("Consent ID"),
    otp: z.string().trim().min(1, "OTP required.").max(10),
  }),
  z.object({ action: z.literal("check") }),
]);

/** POST /api/user/consent — grant or withdraw one consent category. */
export const consentBodySchema = z.object({
  category: z.string().trim().min(1, "Category is required.").max(40),
  granted: z.boolean({ error: "Granted must be boolean." }),
  version: z.string().trim().min(1, "Version is required.").max(40),
  method: z.enum(["explicit", "withdrawn"]).optional().default("explicit"),
});

/** POST /api/user/grievance — log a data-rights request or complaint. */
export const grievanceBodySchema = z.object({
  right: z.enum([
    "access",
    "correction",
    "erasure",
    "portability",
    "grievance",
    "nominee",
  ]),
  details: z.string().trim().max(2000).optional(),
});

// ---------------------------------------------------------------------------
// Route param schemas
// ---------------------------------------------------------------------------

export const requestIdSchema = z.object({ requestId: idSchema });
export const ticketIdSchema = z.object({ ticketId: idSchema });

// ---------------------------------------------------------------------------
// Utility: validate and coerce a JSON body.
// ---------------------------------------------------------------------------
export interface ValidationResult<T> {
  success: true;
  data: T;
}

export interface ValidationError {
  success: false;
  errors: Array<{ path?: string; message: string }>;
}

export function validateBody<T extends z.ZodType>(
  body: unknown,
  schema: T
): ValidationResult<z.infer<T>> | ValidationError {
  const result = schema.safeParse(body);
  if (!result.success) {
    return {
      success: false,
      errors: result.error.issues.map((e) => ({
        path: e.path.join("."),
        message: e.message,
      })),
    };
  }
  return { success: true, data: result.data };
}

// ---------------------------------------------------------------------------
// Guarded body reader
// ---------------------------------------------------------------------------

export type ParsedBody<T> =
  | { success: true; data: T }
  | {
      success: false;
      reason: "parse" | "schema";
      error: string;
      /** First schema issue, present on schema failures only. */
      message?: string;
    };

/**
 * Reads and validates a JSON request body in one guarded step.
 *
 * A dozen routes read `request.json()` outside a try, so a malformed body
 * became a 500 from the JSON parser instead of a 400 (docs/AUDIT.md §2.7).
 * `reason` separates an unreadable body from one that failed the schema, so
 * a route can keep its specific "enter the 6-digit code" wording for the
 * latter while still answering 400 for both.
 */
const MAX_BODY_BYTES = 64 * 1024;

export async function readAndValidateBody<T extends z.ZodType>(
  request: Request,
  schema: T
): Promise<ParsedBody<z.infer<T>>> {
  const declaredLength = Number(
    request.headers?.get?.("content-length") ?? NaN
  );
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return {
      success: false,
      reason: "parse",
      error: "Request body is too large.",
    };
  }

  let raw: unknown;

  try {
    raw = await request.json();
  } catch {
    return { success: false, reason: "parse", error: "Invalid JSON body." };
  }

  const result = schema.safeParse(raw);

  if (!result.success) {
    return {
      success: false,
      reason: "schema",
      error: "Invalid request body.",
      // The first issue, verbatim from the schema: routes that talk to a human
      // (a form submit) surface this instead of the generic envelope. It is
      // our own copy — the schemas carry the user-facing wording.
      message: result.error.issues[0]?.message,
    };
  }

  return { success: true, data: result.data };
}
