import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Notifications",
  description:
    "Status updates from ShipIN: payments received, shipments moving, requests advancing.",
};

export default function NotificationsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
