import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Addresses",
  description:
    "Manage the pickup and delivery addresses your ShipIN requests ship between.",
};

export default function AddressesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
