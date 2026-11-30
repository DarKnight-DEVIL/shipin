import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Request Details",
  description:
    "Quotes, payments, warehouse updates and delivery tracking for this shipping request.",
};

export default function RequestDetailLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
