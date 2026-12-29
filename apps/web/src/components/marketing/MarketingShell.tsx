import PublicChrome from "@/components/marketing/PublicChrome";

/**
 * Shared chrome for the public marketing pages that are not legal policies
 * (`/pricing`, `/calculator`, the comparison pages, the corridor pages).
 *
 * All public pages now share one brand shell (PublicChrome), which owns the
 * header, the title banner and the footer link map. A new marketing page that
 * is not linked there is a page a customer reaches only through search.
 */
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
    <PublicChrome
      title={title}
      description={description}
      updated={updated}
      updatedLabel={updatedLabel}
    >
      {children}
    </PublicChrome>
  );
}
