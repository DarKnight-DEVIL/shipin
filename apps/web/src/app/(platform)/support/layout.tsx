import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Support",
  description:
    "Raise a support ticket and follow the conversation with the ShipIN team.",
};

export default function SupportLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
