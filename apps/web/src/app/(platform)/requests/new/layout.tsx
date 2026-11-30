import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "New Request",
  description:
    "Start a new shipping request: tell us what you are buying, where it ships from and where it goes.",
};

export default function NewRequestLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
