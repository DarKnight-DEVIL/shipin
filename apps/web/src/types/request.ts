import type { Timestamp } from "firebase/firestore";
import type { RequestStatus } from "@/features/requests/services/requestStatus";
// Import remains safely as relative path
import type { Address } from "./address";
import type { Carrier } from "./carrier";

export interface StatusHistory {
  submitted?: Timestamp;
  review?: Timestamp;
  awaiting_payment?: Timestamp;
  paid?: Timestamp;
  refund_offered?: Timestamp;
  refund_requested?: Timestamp;
  purchased?: Timestamp;
  warehouse_received?: Timestamp;
  ready_for_international_shipping?: Timestamp;
  packed?: Timestamp;
  shipped?: Timestamp;
  out_for_delivery?: Timestamp;
  delivered?: Timestamp;
  refunded?: Timestamp;
  rejected?: Timestamp;
}

export interface RequestItem {
  name: string;
  quantity: number;
  url?: string;
  unitPrice?: number;
  subtotal?: number;
}

export type AdditionalItemRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "awaiting_payment"
  | "paid"
  | "purchased"
  | "warehouse_received"
  | "packed"
  | "cancelled";

export interface AdditionalItemRequest {
  id: string;

  item: {
    name: string;
    quantity: number;
    url?: string;
  };

  status: AdditionalItemRequestStatus;

  unitPrice?: number;
  subtotal?: number;

  serviceFee?: number;
  repackingFee?: number;
  storageFee?: number;
  totalDue?: number;

  amountPaid?: number;

  orderChangeHold?: boolean;

  // This quote belongs ONLY to the additional item
  quote?: {
    unitPrice: number;
    subtotal: number;
    serviceFee: number;
    repackingFee: number;
    storageFee: number;
    totalDue: number;
    createdAt?: Timestamp;
    expiresAt?: Timestamp;
  };

  requestedAt?: Timestamp;
  reviewedAt?: Timestamp;
  approvedAt?: Timestamp;
  paidAt?: Timestamp;
  purchasedAt?: Timestamp;
  warehouseReceivedAt?: Timestamp;
  packedAt?: Timestamp;
}

export interface QuoteBreakdown {
  productsTotal: number;
  domesticShipping: number;
  internationalShipping: number;
  serviceFee: number;
  inspectionFee?: number;
  holdFee?: number;
  grandTotal: number;
}

export interface QuoteItem {
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface Quote {
  version: number;

  items: RequestItem[];

  breakdown: QuoteBreakdown;

  serviceFeeRule?: string;

  createdAt?: Timestamp;
  updatedAt?: Timestamp;

  expiresAt?: Timestamp;
  acceptedAt?: Timestamp;

  regeneratedCount?: number;
  expired?: boolean;
  regenerationRequested?: boolean;
}

export interface TrackingEvent {
  code: string;
  description: string;
  location?: string;
  occurredAt: string;
}

export interface Tracking {
  internalTrackingId: string;

  carrier?: Carrier;

  trackingNumber?: string;

  /** Carrier feed, pulled by the tracking proxy. Newest first. */
  events?: TrackingEvent[];

  /** The carrier's own status word, e.g. `in_transit`. */
  carrierStatus?: string;

  /** When the proxy last called the carrier. */
  lastSyncedAt?: Timestamp;

  /** True once the parcel is delivered: polling stops permanently. */
  syncPaused?: boolean;

  deliveredAt?: Timestamp;

  /** Which adapter produced the events (`indiapost` or `placeholder`). */
  provider?: string;

  trackingUrl?: string;

  estimatedDelivery?: string;

  createdAt?: Timestamp;
}

export interface Payment {
  provider: "paypal" | "wallet";
  orderId: string;
  captureId?: string;
  amount: number;
  amountPaid?: number;
  walletAmount?: number;
  paypalAmount?: number;
  processingFee?: number;
  currency?: string;
  paidAt?: Timestamp;
}

export interface AdditionalPayment {
  id: string;

  additionalItemRequestId: string;

  provider: "paypal" | "wallet";

  orderId?: string;
  captureId?: string;

  amount: number;

  currency?: string;

  status: "pending" | "completed" | "failed" | "refunded";

  createdAt?: Timestamp;
  paidAt?: Timestamp;
}

export interface WarehouseInspection {
  weight?: number;
  length?: number;
  width?: number;
  height?: number;
  condition?: string;
  photos?: string[];
  notes?: string;
  receivedAt?: Timestamp;
}

export interface WarehouseOptions {
  inspection: "none" | "standard" | "detailed";
  shippingPreference: "auto" | "approval" | "hold";
}

export interface ServiceSelections {
  inspection: "none" | "standard" | "detailed";
  shippingPreference: "auto" | "approval" | "hold";
}

export interface StorageInfo {
  startedAt?: Timestamp;
  freeUntil?: Timestamp;
  dailyFine?: number;
  accumulatedFine?: number;
  lastFineUpdate?: Timestamp;
  active?: boolean;
}

export interface OrderChangeInfo {
  active: boolean;

  // True when the original parcel was already
  // packed before the customer requested the change
  requiresRepacking?: boolean;

  // One-time $2 charge
  repackingFee?: number;

  // One-time $3 storage charge
  storageFee?: number;

  storageFeeApplied?: boolean;

  startedAt?: Timestamp;
  completedAt?: Timestamp;
}

export interface Consolidation {
  enabled: boolean;
  clearanceId?: string;
  consolidatedAt?: Timestamp;
  shipmentId?: string;
}

export type RefundPreference = "wallet" | "original_payment";

export interface RefundRequest {
  status: "requested" | "processing" | "completed";

  preference: RefundPreference;

  amount: number;

  walletAmount?: number;

  paypalAmount?: number;

  requestedAt?: Timestamp;

  processedAt?: Timestamp;

  /*
   * ========================================
   * ADMIN REFUND PROCESSING
   * ========================================
   *
   * These fields track which portions of
   * the refund have actually been completed.
   */

  walletAuthorization?: "authorized";

  walletAuthorizedAt?: Timestamp;

  walletStatus?: "completed";

  walletCompletedAt?: Timestamp;

  paypalRefundStatus?: "completed";

  paypalRefundAmount?: number;

  paypalRefundTransactionId?: string;

  paypalRefundedAt?: Timestamp;
}

export interface InspectionPhoto {
  id: string;
  url: string;
  caption?: string;
  uploadedAt?: Timestamp;
}

export interface WarehouseChecklist {
  packageReceived: boolean;
  inspectionCompleted: boolean;
  photosUploaded: boolean;
  measured: boolean;
  readyForShipment: boolean;
}

/**
 * One inspection clip stored in R2.
 *
 * `url` is the object key, not a public URL: the customer reads it through
 * /api/r2/view, which presigns per ownership. The stored metadata comes from a
 * HEAD of the object at append time (see the warehouse inspection videos
 * route), so it describes what R2 holds.
 */
export interface InspectionVideo {
  id: string;
  url: string;
  caption?: string;
  sizeBytes?: number;
  contentType?: string;
  uploadedAt?: Timestamp;
}

export interface WarehouseRecord {
  location?: string;
  shelf?: string;
  bin?: string;
  weight?: number;
  length?: number;
  width?: number;
  height?: number;

  // Existing WarehousePanel fields
  condition?: string;
  notes?: string;

  // Inspection
  inspectionPhotos?: string[];
  inspectionVideos?: InspectionVideo[];

  // Checklist
  checklist?: WarehouseChecklist;

  // Timestamps
  receivedAt?: Timestamp;
  completedAt?: Timestamp;
  arrivalDate?: Timestamp;
  inspectionCompletedAt?: Timestamp;
  approvedAt?: Timestamp;
  packedAt?: Timestamp;
  holdStartedAt?: Timestamp;

  // Storage data
  storageFee?: number;
  storageDays?: number;

  photos?: string[];
}

export interface PartialRefund {
  id: string;

  amount: number;

  reason: string;

  method: "wallet" | "original_payment";

  paypalRefundTransactionId?: string;

  createdAt?: Timestamp;

  createdBy: string;

  createdByEmail?: string;

  walletRefundAmount?: number;

  paypalRefundAmount?: number;
}

/**
 * One store's purchase for a request.
 *
 * A request often spans several stores, so purchases are recorded as a list
 * rather than a single vendor: each entry keeps the order number and receipt
 * link needed to chase a missing parcel or support a refund claim.
 */
export interface PurchaseVendorRecord {
  vendor: string;
  orderNumber?: string;
  amount: number;
  receiptUrl?: string;
  notes?: string;
  recordedAt?: Timestamp;
  recordedBy?: string;
  recordedByEmail?: string | null;
}

export interface Request {
  id: string;
  userId: string;
  email: string;
  customerName?: string;

  /** Document schema version for migrations. Default: 1 */
  schemaVersion?: number;

  status: RequestStatus;

  rejectionReason?: string;
  rejectedAt?: Timestamp;

  statusHistory?: StatusHistory;
  partialRefunds?: PartialRefund[];
  totalRefundedAmount?: number;

  items: RequestItem[];

  /*
   * Customer requests to add products
   * after the original request was submitted.
   */
  additionalItemRequests?: AdditionalItemRequest[];

  /*
   * Separate payments generated by
   * approved additional items.
   */
  additionalPayments?: AdditionalPayment[];

  /*
   * Indicates that the shipment is being
   * held because of an order modification.
   */
  orderChange?: OrderChangeInfo;

  warehouseOptions: WarehouseOptions;

  serviceSelections?: ServiceSelections;

  quote?: Quote;

  quoteRegenerationRequested?: boolean;

  quoteRequestedAt?: Date | string | Timestamp | null;

  payment?: Payment;

  /*
   * Purchases made on the customer's behalf.
   * Written by the purchasing page; `purchasedAt` marks the first entry.
   */
  purchases?: PurchaseVendorRecord[];
  purchasedAt?: Timestamp;

  refundOffer?: {
    offered: boolean;
    reason?: string;
    offeredAt?: Timestamp;
  };

  partialRefundOffer?: {
    id: string;
    amount: number;
    reason: string;
    status: "offered" | "accepted" | "completed" | "declined";
    createdAt?: Timestamp;
    createdBy: string;
    createdByEmail?: string | null;
    selectedMethod?: "wallet" | "original_payment";
    selectedAt?: Timestamp;
  };

  refundRequest?: RefundRequest;

  tracking?: Tracking;

  warehouse?: WarehouseRecord;

  storage?: StorageInfo;

  consolidation?: Consolidation;

  // Replaced / Verified: Contains the full strongly-typed Address object
  shippingAddress?: Address;

  createdAt?: Timestamp;

  updatedAt?: Timestamp;
}
