import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "My Requests",
  description:
    "Track every shipping request you have filed with ShipIN, from quote to delivery.",
};

export default function RequestsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
