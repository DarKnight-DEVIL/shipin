import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Complete Payment",
  description: "Pay for this shipping request securely through PayPal.",
};

export default function PaymentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
