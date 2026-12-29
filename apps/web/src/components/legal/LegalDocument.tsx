import PublicChrome from "@/components/marketing/PublicChrome";

/**
 * Shared chrome for the legal and guide pages.
 *
 * Every policy page needs the same header, heading level and footer links, and
 * five pages carrying their own copy is how a site ends up with a footer that
 * still links to a policy someone renamed. One component, one link list, one
 * shared public shell (PublicChrome).
 */
export default function LegalDocument({
  title,
  updated,
  updatedLabel = "Last updated",
  children,
}: {
  title: string;
  updated: string;
  updatedLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <PublicChrome
      title={title}
      updated={updated}
      updatedLabel={updatedLabel}
      narrow
    >
      {children}
    </PublicChrome>
  );
}
