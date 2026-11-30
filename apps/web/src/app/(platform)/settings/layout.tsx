import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Settings",
  description:
    "Your ShipIN profile, sign-in security and notification preferences.",
};

export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
