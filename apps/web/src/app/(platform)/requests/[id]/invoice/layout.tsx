import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Invoice",
  description: "The itemised invoice for this shipping request.",
};

export default function InvoiceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
