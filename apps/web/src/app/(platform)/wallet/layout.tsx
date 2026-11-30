import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Wallet",
  description:
    "Your ShipIN wallet: balance, credits and every transaction in one statement.",
};

export default function WalletLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
