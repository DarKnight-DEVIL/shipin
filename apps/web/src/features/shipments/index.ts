/**
 * @fileoverview Shipments feature – barrel export.
 */

export {
  getShipment,
  getShipmentRequests,
  getUserShipments,
  markShipmentShipped,
  markShipmentDelivered,
  removeRequestFromShipment,
  saveConsolidatedPackage,
  finalizeShipment,
} from "./client/shipments";
