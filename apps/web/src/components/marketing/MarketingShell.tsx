import Link from "next/link";

import { CORRIDORS, corridorHref } from "@/config/corridors";

/**
 * Shared chrome for the public marketing pages that are not legal policies
 * (`/pricing`, `/calculator`, the comparison pages).
 *
 * It mirrors `LegalDocument`'s header and footer so the public site reads as
 * one place, without the "last updated" line that only makes sense on a policy.
 * The footer links are the public navigation in one list: a new marketing page
 * that is not linked here is a page a customer reaches only through search.
 */
const FOOTER_LINKS = [
  { href: "/", label: "Home" },
  { href: "/about", label: "About" },
  { href: "/faq", label: "FAQ" },
  { href: "/pricing", label: "Pricing" },
  { href: "/calculator", label: "Cost calculator" },
  { href: "/shoppre-alternative", label: "ShoppRe comparison" },
  { href: "/shopindiase-alternative", label: "ShopIndiaSe comparison" },
  { href: "/track", label: "Track a shipment" },
  { href: "/privacy-policy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Service" },
  { href: "/acceptable-use", label: "Acceptable Use" },
  { href: "/refund-policy", label: "Refund Policy" },
  { href: "/accessibility", label: "Accessibility" },
  { href: "/status", label: "Service status" },
];

export default function MarketingShell({
  title,
  description,
  updated,
  updatedLabel = "Checked",
  children,
}: {
  title: string;
  description: string;
  updated?: string;
  /** What `updated` means on this page: reviewed facts vs verified lane data. */
  updatedLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <header className="border-b border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="mb-8 inline-flex items-center gap-2 text-lg font-semibold text-gray-900 hover:opacity-80 dark:text-white"
          >
            <span className="text-2xl font-bold">ShipIN</span>
          </Link>
          <h1 className="text-3xl font-bold text-gray-900 sm:text-4xl dark:text-white">
            {title}
          </h1>
          <p className="mt-4 max-w-3xl text-lg text-gray-600 dark:text-gray-300">
            {description}
          </p>
          {updated ? (
            <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">
              {updatedLabel} {updated}
            </p>
          ) : null}
        </div>
      </header>

      <article className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
        {children}
      </article>

      <footer className="mt-16 border-t border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
          <nav
            aria-label="Public pages"
            className="flex flex-wrap justify-center gap-x-6 gap-y-2"
          >
            {FOOTER_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-sm text-gray-700 underline decoration-gray-400 underline-offset-2 hover:decoration-gray-700 dark:text-gray-300 dark:decoration-gray-600 dark:hover:decoration-gray-300"
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <nav
            aria-label="Published corridors"
            className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-2"
          >
            {CORRIDORS.map((corridor) => (
              <Link
                key={corridor.slug}
                href={corridorHref(corridor)}
                className="text-xs text-gray-600 underline decoration-gray-300 underline-offset-2 hover:decoration-gray-600 dark:text-gray-400 dark:decoration-gray-700 dark:hover:decoration-gray-400"
              >
                India to {corridor.countryName}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </main>
  );
}
