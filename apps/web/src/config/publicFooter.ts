/**
 * Public footer navigation, shared by the landing page and PublicChrome.
 *
 * One list keeps the landing footer and the marketing/legal footer from
 * drifting apart: a page linked in one place is linked in the other.
 */
export interface PublicFooterLink {
  href: string;
  label: string;
}

export const PUBLIC_FOOTER_EXPLORE: readonly PublicFooterLink[] = [
  { href: "/", label: "Home" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/pricing", label: "Pricing" },
  { href: "/calculator", label: "Cost calculator" },
  { href: "/track", label: "Track a shipment" },
  { href: "/about", label: "About" },
  { href: "/faq", label: "FAQ" },
  { href: "/status", label: "Service status" },
];

export const PUBLIC_FOOTER_GUIDES: readonly PublicFooterLink[] = [
  { href: "/shop-from-india", label: "Shop from India" },
  { href: "/inspection", label: "Inspection" },
  { href: "/customs-duties", label: "Customs & duties" },
  { href: "/dhl-vs-forwarder", label: "Courier vs forwarder" },
  { href: "/shoppre-alternative", label: "ShoppRe comparison" },
  { href: "/shopindiase-alternative", label: "ShopIndiaSe comparison" },
  { href: "/fees", label: "Every fee, itemised" },
];

export const PUBLIC_FOOTER_LEGAL: readonly PublicFooterLink[] = [
  { href: "/privacy-policy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Service" },
  { href: "/acceptable-use", label: "Acceptable Use" },
  { href: "/refund-policy", label: "Refund Policy" },
  { href: "/cookie-policy", label: "Cookie Policy" },
  { href: "/disclaimer", label: "Disclaimer" },
  { href: "/accessibility", label: "Accessibility" },
  { href: "/licences", label: "Licences" },
  { href: "/subprocessors", label: "Subprocessors" },
];
