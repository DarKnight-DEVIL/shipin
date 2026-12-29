import Link from "next/link";

import CookieSettingsButton from "@/components/CookieSettingsButton";
import { CORRIDORS, corridorHref } from "@/config/corridors";
import {
  PUBLIC_FOOTER_EXPLORE,
  PUBLIC_FOOTER_GUIDES,
  PUBLIC_FOOTER_LEGAL,
} from "@/config/publicFooter";
import { siteConfig } from "@/config/site";
import "@/styles/marketing.css";

/**
 * Shared chrome for every public marketing, guide and policy page.
 *
 * Gives the public site one warm, dark-first identity (the landing page's ink
 * and saffron palette) instead of the gray/purple default each page used to
 * carry. Contains the site header, the title banner and the footer link map;
 * `MarketingShell` and `LegalDocument` wrap it for their two widths.
 */

function BrandMark() {
  return (
    <span className="mkt-brand__mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        <rect
          x="1.5"
          y="1.5"
          width="21"
          height="21"
          rx="5"
          fill="currentColor"
        />
        <path
          d="M7 14.5h8.5M12 10.5l4 4-4 4"
          stroke="#0c0a09"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="7" cy="9" r="1.5" fill="#ffc23d" />
      </svg>
    </span>
  );
}

function Brand() {
  return (
    <Link href="/" className="mkt-brand" aria-label="ShipIN home">
      <BrandMark />
      <span className="mkt-brand__name">
        Ship<span>IN</span>
      </span>
    </Link>
  );
}

export default function PublicChrome({
  title,
  description,
  updated,
  updatedLabel = "Checked",
  narrow = false,
  children,
}: {
  title: string;
  description?: string;
  updated?: string;
  /** What `updated` means on this page: reviewed facts vs verified lane data. */
  updatedLabel?: string;
  /** Narrower measure for policy/guide pages. */
  narrow?: boolean;
  children: React.ReactNode;
}) {
  const wrap = narrow ? "mkt-wrap mkt-wrap--narrow" : "mkt-wrap";

  return (
    <div className="mkt">
      <a className="mkt-skip" href="#mkt-main">
        Skip to content
      </a>

      <header className="mkt-header">
        <div className="mkt-wrap mkt-header__inner">
          <Brand />

          <nav className="mkt-nav" aria-label="Primary">
            <Link href="/how-it-works">How it works</Link>
            <Link href="/pricing">Pricing</Link>
            <Link href="/calculator">Calculator</Link>
            <Link href="/faq">FAQ</Link>
            <Link href="/track">Track</Link>
          </nav>

          <div className="mkt-header__actions">
            <Link href="/login" className="mkt-header__signin">
              Sign in
            </Link>
            <Link
              href="/login?next=%2Frequests%2Fnew"
              className="mkt-btn mkt-btn--primary mkt-btn--sm"
            >
              Start a request
            </Link>
          </div>
        </div>
      </header>

      <main id="mkt-main">
        <div className="mkt-hero">
          <div className={wrap}>
            <h1 className="mkt-title">{title}</h1>
            {description ? <p className="mkt-desc">{description}</p> : null}
            {updated ? (
              <p className="mkt-meta">
                {updatedLabel}: {updated}
              </p>
            ) : null}
          </div>
        </div>

        <div className={`${wrap} mkt-main mkt-body`}>{children}</div>
      </main>

      <footer className="mkt-footer">
        <div className="mkt-wrap">
          <div className="mkt-footer__grid">
            <div className="mkt-footer__brand">
              <Brand />
              <p>
                Procurement, warehousing and freight from India, registered in
                Visakhapatnam with the consolidation hub in Mumbai.
              </p>
              <address>
                <a href={`mailto:${siteConfig.contact.email}`}>
                  {siteConfig.contact.email}
                </a>
                <br />
                <a href="tel:+919356609154">+91 9356609154</a>
                <br />
                Mon to Sat, 09:00 to 19:00 IST
              </address>
            </div>

            <div className="mkt-footer__col">
              <h2>Explore</h2>
              <ul>
                {PUBLIC_FOOTER_EXPLORE.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href}>{link.label}</Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mkt-footer__col">
              <h2>Guides</h2>
              <ul>
                {PUBLIC_FOOTER_GUIDES.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href}>{link.label}</Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mkt-footer__col">
              <h2>Corridors</h2>
              <ul>
                {CORRIDORS.map((corridor) => (
                  <li key={corridor.slug}>
                    <Link href={corridorHref(corridor)}>
                      India to {corridor.countryName}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mkt-footer__col">
              <h2>Legal</h2>
              <ul>
                {PUBLIC_FOOTER_LEGAL.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href}>{link.label}</Link>
                  </li>
                ))}
                <li>
                  <CookieSettingsButton />
                </li>
              </ul>
            </div>
          </div>

          <div className="mkt-footer__meta">
            <span>© 2026 ShipIN Logistics</span>
            <span>Registered in Visakhapatnam · Hub in Mumbai</span>
            <span>All corridors operational</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
