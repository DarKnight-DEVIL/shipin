import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Shipment",
  description:
    "Carrier, consignment number and every scan on this shipment's journey to your door.",
};

export default function ShipmentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
