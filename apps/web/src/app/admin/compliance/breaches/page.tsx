import type { Metadata } from "next";

import BreachRegister from "@/components/admin/compliance/BreachRegister";

export const metadata: Metadata = {
  title: "Breach register — ShipIN Admin",
  robots: { index: false, follow: false },
};

export default function AdminBreachRegisterPage() {
  return <BreachRegister />;
}
