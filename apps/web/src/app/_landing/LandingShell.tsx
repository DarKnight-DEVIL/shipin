"use client";
import Link from "next/link";

import { siteConfig } from "@/config/site";

import StickyMobileCTA from "@/components/StickyMobileCTA";
import CookieSettingsButton from "@/components/CookieSettingsButton";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bricolage_Grotesque } from "next/font/google";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import type { ServiceBand } from "@/config/serviceBands";
import { ArrowUpRight, Check } from "@/components/marketing/landing/icons";
import CtaSection from "@/components/marketing/landing/CtaSection";
import FaqSection from "@/components/marketing/landing/FaqSection";
import NetworkSection from "@/components/marketing/landing/NetworkSection";
import PlatformSection from "@/components/marketing/landing/PlatformSection";
import PricingSection from "@/components/marketing/landing/PricingSection";
import ProofSection, {
  metrics,
} from "@/components/marketing/landing/ProofSection";
import type Lenis from "lenis";
import "lenis/dist/lenis.css";
import "../landing.css";
import dynamic from "next/dynamic";

/*
 * three.js is a deliberate dependency: this 1,200-line interactive globe is
 * the landing hero's centerpiece and has no lighter equivalent that keeps the
 * click-to-select markers. It ships as a lazy, client-only chunk (bundle
 * budgets gate it), and the loading fallback below keeps the hero panel from
 * reading as broken while that chunk and its textures arrive. If the globe is
 * ever redesigned, an SVG/canvas replacement is the path to dropping the
 * dependency - until then it stays.
 */
const GlobeDashboard = dynamic(
  () => import("@/components/globe-dashboard/GlobeDashboard"),
  {
    ssr: false,
    loading: () => <div className="globe-panel__loading" aria-hidden="true" />,
  }
);

const display = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

const marketTicker = [
  "London",
  "Dubai",
  "Singapore",
  "New York",
  "Toronto",
  "Berlin",
  "Sydney",
  "Nairobi",
  "Tokyo",
  "São Paulo",
];

export default function Home() {
  const [loggedIn, setLoggedIn] = useState(false);
  const [activePlan, setActivePlan] = useState<ServiceBand | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [globeMotion, setGlobeMotion] = useState(true);

  const lenisRef = useRef<Lenis | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const startHref = loggedIn ? "/dashboard" : "/login?next=/requests/new";
  const accountHref = loggedIn ? "/dashboard" : "/login";
  const accountLabel = loggedIn ? "Dashboard" : "Sign in";

  useEffect(() => {
    if (!auth) return;
    try {
      return onAuthStateChanged(auth, (user) => setLoggedIn(Boolean(user)));
    } catch {
      return undefined;
    }
  }, []);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let cancelled = false;
    let frame = 0;
    let lenis: Lenis | null = null;

    import("lenis").then(({ default: Lenis }) => {
      if (cancelled) return;
      lenis = new Lenis({
        duration: 1.05,
        smoothWheel: true,
        anchors: true,
      });
      lenisRef.current = lenis;

      const raf = (time: number) => {
        lenis?.raf(time);
        frame = requestAnimationFrame(raf);
      };
      frame = requestAnimationFrame(raf);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      lenis?.destroy();
      lenisRef.current = null;
    };
  }, []);

  const closePlan = useCallback(() => setActivePlan(null), []);

  useEffect(() => {
    if (!activePlan) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const body = document.body;
    const root = document.documentElement;

    lenisRef.current?.stop();
    body.style.overflow = "hidden";
    root.classList.add("has-dialog");

    const panel = dialogRef.current;
    const getFocusable = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      ).filter((element) => element.offsetParent !== null);

    getFocusable()[0]?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setActivePlan(null);
        return;
      }
      if (event.key !== "Tab") return;

      const items = getFocusable();
      if (items.length === 0) return;

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || !panel?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      body.style.overflow = "";
      root.classList.remove("has-dialog");
      lenisRef.current?.start();
      previouslyFocused?.focus();
    };
  }, [activePlan]);

  useEffect(() => {
    if (!menuOpen) return;

    const body = document.body;
    body.style.overflow = "hidden";

    const panel = menuRef.current;
    const getFocusable = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>(
          "a[href], button:not([disabled])"
        ) ?? []
      ).filter((element) => element.offsetParent !== null);

    const focusTimer = window.setTimeout(() => getFocusable()[0]?.focus(), 60);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuOpen(false);
        menuButtonRef.current?.focus();
        return;
      }
      if (event.key !== "Tab") return;

      const items = getFocusable();
      if (items.length === 0) return;

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || !panel?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const desktop = window.matchMedia("(min-width: 901px)");
    const onChange = () => {
      if (desktop.matches) setMenuOpen(false);
    };

    document.addEventListener("keydown", onKeyDown);
    desktop.addEventListener("change", onChange);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
      desktop.removeEventListener("change", onChange);
      body.style.overflow = "";
    };
  }, [menuOpen]);

  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".shipin");
    if (!root) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      root.style.setProperty(
        "--sp",
        String(max > 0 ? window.scrollY / max : 0)
      );
      root.style.setProperty("--sy", String(window.scrollY));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    let io: IntersectionObserver | undefined;
    if (!calm) {
      const observer = new IntersectionObserver(
        (entries) =>
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            entry.target.classList.add("is-in");
            observer.unobserve(entry.target);
          }),
        { threshold: 0.12 }
      );
      io = observer;
      root
        .querySelectorAll(
          ".section-head, .steps, .proof__inner, .network__grid, .pricing__grid, .faq__grid, .cta__panel"
        )
        .forEach((el) => {
          el.classList.add("js-reveal");
          observer.observe(el);
        });
    }

    let last: HTMLElement | null = null;
    const resetTilt = (el: HTMLElement | null) => {
      el?.style.setProperty("--tx", "0deg");
      el?.style.setProperty("--ty", "0deg");
    };
    const onMove = (event: PointerEvent) => {
      if (!calm) {
        root.style.setProperty(
          "--px",
          String(event.clientX / window.innerWidth - 0.5)
        );
        root.style.setProperty(
          "--py",
          String(event.clientY / window.innerHeight - 0.5)
        );
      }
      const card = (event.target as HTMLElement).closest<HTMLElement>(
        ".step, .plan, .telemetry"
      );
      if (card !== last) {
        resetTilt(last);
        last = card;
      }
      if (!card) return;
      const box = card.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width;
      const y = (event.clientY - box.top) / box.height;
      card.style.setProperty("--mx", `${x * 100}%`);
      card.style.setProperty("--my", `${y * 100}%`);
      if (!calm) {
        card.style.setProperty("--tx", `${((0.5 - y) * 7).toFixed(2)}deg`);
        card.style.setProperty("--ty", `${((x - 0.5) * 7).toFixed(2)}deg`);
      }
    };
    root.addEventListener("pointermove", onMove);

    return () => {
      window.removeEventListener("scroll", onScroll);
      root.removeEventListener("pointermove", onMove);
      io?.disconnect();
    };
  }, []);

  /*
   * No plan parameter: nothing downstream reads one - `/requests/new` prices
   * the order from the quote - so `?plan=express` used to carry a tier the
   * checkout had no way to honour.
   */
  const requestHref = () => {
    const target = "/requests/new";
    return loggedIn ? target : `/login?next=${encodeURIComponent(target)}`;
  };

  const closeMenu = () => setMenuOpen(false);

  return (
    <div className={`shipin ${display.variable}`}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header className="site-header">
        <div className="shell site-header__inner">
          <Link href="/" className="brand" aria-label="ShipIN home">
            <span className="brand__mark" aria-hidden="true">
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
                  stroke="var(--paper)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="7" cy="9" r="1.5" fill="var(--rust)" />
              </svg>
            </span>
            <span className="brand__name">
              Ship<span>IN</span>
            </span>
          </Link>

          <nav className="nav" aria-label="Primary">
            <a href="#platform">Pipeline</a>
            <a href="#network">Network</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
          </nav>

          <div className="site-header__actions">
            <Link href={accountHref} className="text-link site-header__account">
              {accountLabel}
            </Link>
            <Link href={startHref} className="btn btn--primary btn--sm">
              Start a request
              <ArrowUpRight />
            </Link>
            <button
              ref={menuButtonRef}
              type="button"
              className="menu-button"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span
                className={
                  menuOpen ? "menu-button__bars is-open" : "menu-button__bars"
                }
                aria-hidden="true"
              >
                <span />
                <span />
              </span>
            </button>
          </div>
        </div>
      </header>

      {menuOpen && (
        <div
          ref={menuRef}
          className="mobile-menu"
          id="mobile-menu"
          role="dialog"
          aria-modal="true"
          aria-label="Site menu"
        >
          <nav aria-label="Mobile">
            <a href="#platform" onClick={closeMenu}>
              Pipeline
            </a>
            <a href="#network" onClick={closeMenu}>
              Network
            </a>
            <a href="#pricing" onClick={closeMenu}>
              Pricing
            </a>
            <a href="#faq" onClick={closeMenu}>
              FAQ
            </a>
          </nav>
          <div className="mobile-menu__foot">
            <Link
              href={accountHref}
              className="btn btn--ghost"
              onClick={closeMenu}
            >
              {accountLabel}
            </Link>
            <Link
              href={startHref}
              className="btn btn--primary"
              onClick={closeMenu}
            >
              Start a request
              <ArrowUpRight />
            </Link>
            <p className="mono-note">
              Mumbai hub · Replies within one business day
            </p>
          </div>
        </div>
      )}

      <main id="main">
        <StickyMobileCTA />
        <section className="hero">
          <div className="scene" aria-hidden="true">
            <span className="scene__ring" />
            <span className="scene__ring scene__ring--b" />
            <div className="scene__card scene__card--a">
              <div className="scene__k">
                Manifest SH-2048 <i>In transit</i>
              </div>
              <strong>Mumbai → Berlin</strong>
              <small>ETA 20 Oct · Frankfurt handoff</small>
              <div className="scene__bar" />
            </div>
            <div className="scene__card scene__card--b">
              <div className="scene__k">
                Checked at hub <i>QA</i>
              </div>
              <strong>4 of 4 units matched</strong>
              <div className="hub">
                <div className="hub__ring">
                  <svg viewBox="0 0 52 52">
                    <defs>
                      <linearGradient id="hub-grad" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0" stopColor="#ffc23d" />
                        <stop offset="1" stopColor="#ff3d6e" />
                      </linearGradient>
                    </defs>
                    <circle className="hub__track" cx="26" cy="26" r="18" />
                    <circle className="hub__arc" cx="26" cy="26" r="18" />
                  </svg>
                  <span className="hub__num" />
                </div>
                <ul className="hub__list">
                  <li>
                    <span className="hub__tick">
                      <svg viewBox="0 0 10 10">
                        <path d="M2 5.2l2 2L8 3" pathLength={1} />
                      </svg>
                    </span>
                    Item count
                  </li>
                  <li>
                    <span className="hub__tick">
                      <svg viewBox="0 0 10 10">
                        <path d="M2 5.2l2 2L8 3" pathLength={1} />
                      </svg>
                    </span>
                    Condition
                  </li>
                  <li>
                    <span className="hub__tick">
                      <svg viewBox="0 0 10 10">
                        <path d="M2 5.2l2 2L8 3" pathLength={1} />
                      </svg>
                    </span>
                    Photos taken
                  </li>
                </ul>
              </div>
            </div>
            <div className="scene__card scene__card--c">
              <div className="scene__k">Export cleared</div>
              <strong>Duties prepaid</strong>
              <small>15 Oct, 11:20 · Mumbai</small>
            </div>
            <div className="scene__card scene__card--d">
              <div className="scene__k">Freight saved</div>
              <span className="scene__big">40%</span>
              <small>after consolidation</small>
            </div>
          </div>
          <div className="shell">
            <div className="hero__split">
              <div className="hero__text">
                <h1 className="hero__title">
                  <span className="hero__line">
                    <span>Buy from India.</span>
                  </span>
                  <span className="hero__line">
                    <span>
                      Deliver <em>anywhere.</em>
                    </span>
                  </span>
                </h1>

                <p className="hero__lede">
                  ShipIN buys on your behalf from any Indian store, inspects
                  what arrives, packs it into one manifest, and forwards it to
                  your address. You send a link. We handle the rest.
                </p>

                <div
                  className="hero__cta-group"
                  style={{
                    display: "flex",
                    gap: "12px",
                    marginTop: "16px",
                    flexWrap: "wrap",
                  }}
                >
                  <Link
                    href={startHref}
                    className="btn btn--primary btn--lg"
                    style={{ minWidth: "200px" }}
                  >
                    <span>Start a request</span>
                    <ArrowUpRight className="ml-2" />
                  </Link>
                  <Link
                    href="#platform"
                    className="btn btn--ghost btn--lg"
                    style={{ minWidth: "180px" }}
                  >
                    See how it works
                  </Link>
                </div>

                <a
                  href="#platform"
                  className="text-link text-link--arrow hero__more"
                >
                  See how the pipeline runs
                  <span aria-hidden="true">↓</span>
                </a>

                <p className="mono-note hero__note">
                  No account needed for a quote · Average reply in 1 business
                  day
                </p>
              </div>

              <div className="globe-panel">
                <div className="globe-panel__bar">
                  <span className="status">
                    <span className="status__dot" aria-hidden="true" />
                    Live network
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={globeMotion}
                    aria-label="Globe animation"
                    className="motion-toggle globe-switch"
                    onClick={() => setGlobeMotion((on) => !on)}
                  >
                    <span>Animation</span>
                    <span className="globe-switch__track" aria-hidden="true">
                      <span className="globe-switch__thumb" />
                    </span>
                  </button>
                </div>
                <div className="globe-panel__canvas">
                  <GlobeDashboard
                    darkMode={true}
                    bgColor="#0c0a09"
                    motionEnabled={globeMotion}
                    showMotionToggle={false}
                  />
                </div>
              </div>
            </div>

            {/*
             * Same provable numbers the proof section carries below - the
             * invented statistics that used to sit here ("42 corridors",
             * "6.2d median", "40% freight saved", "99.2% manifest accuracy",
             * nothing behind them) were an unsupported-claims defect, not a
             * copy choice. One source of truth: the `metrics` array.
             */}
            <dl className="hero__stats">
              {metrics.slice(0, 3).map((metric) => (
                <div className="stat" key={metric.label}>
                  <dt className="stat__label">{metric.label}</dt>
                  <dd className="stat__value">{metric.value}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="market-strip" aria-label="Destinations we ship to">
            <div className="market-strip__track">
              {[...marketTicker, ...marketTicker].map((market, index) => (
                <span
                  className="market-strip__item"
                  key={`${market}-${index}`}
                  aria-hidden={index >= marketTicker.length}
                >
                  {market}
                </span>
              ))}
            </div>
          </div>
        </section>

        <PlatformSection />

        <ProofSection />

        <NetworkSection />

        <PricingSection onSelectPlan={setActivePlan} />

        <FaqSection startHref={startHref} />

        <CtaSection startHref={startHref} />
      </main>

      <footer className="site-footer">
        <div className="shell">
          <div className="footer__grid">
            <div className="footer__brand">
              <Link
                href="/"
                className="brand brand--light"
                aria-label="ShipIN home"
              >
                <span className="brand__mark" aria-hidden="true">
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
                      stroke="var(--ink)"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="7" cy="9" r="1.5" fill="var(--rust)" />
                  </svg>
                </span>
                <span className="brand__name">
                  Ship<span>IN</span>
                </span>
              </Link>
              <p>
                Procurement, warehousing and freight from India, registered in
                Visakhapatnam with the consolidation hub in Mumbai.
              </p>
              <address className="footer__address">
                ShipIN, Visakhapatnam, Andhra Pradesh
                <br />
                India
                <br />
                Mon to Sat, 09:00 to 19:00 IST
                <br />
                <a href="tel:+919356609154">+91 9356609154</a>
                {" · "}
                <a href={`mailto:${siteConfig.contact.email}`}>
                  {siteConfig.contact.email}
                </a>
              </address>
            </div>

            <div className="footer__col">
              <h2>Platform</h2>
              <ul>
                <li>
                  <a href="#platform">Pipeline</a>
                </li>
                <li>
                  <a href="#network">Network</a>
                </li>
                <li>
                  <a href="#pricing">Pricing</a>
                </li>
                <li>
                  <Link href="/pricing">Full fee list</Link>
                </li>
                <li>
                  <Link href="/calculator">Cost calculator</Link>
                </li>
                <li>
                  <a href="#faq">FAQ</a>
                </li>
                <li>
                  <Link href="/track">Track a shipment</Link>
                </li>
                <li>
                  <Link href="/shoppre-alternative">Compare ShoppRe</Link>
                </li>
                <li>
                  <Link href="/shopindiase-alternative">
                    Compare ShopIndiaSe
                  </Link>
                </li>
              </ul>
            </div>

            <div className="footer__col">
              <h2>Account</h2>
              <ul>
                <li>
                  <Link href={accountHref}>{accountLabel}</Link>
                </li>
                <li>
                  <Link href={startHref}>New request</Link>
                </li>
                <li>
                  <a href={`mailto:${siteConfig.contact.email}`}>
                    {siteConfig.contact.email}
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="footer__base">
            <span>© 2026 ShipIN Logistics</span>
            <span className="status status--footer">
              <span className="status__dot" aria-hidden="true" />
              All corridors operational
            </span>
            <span>Registered in Visakhapatnam &middot; Hub in Mumbai</span>
            <a href="/about" className="footer__link">
              About
            </a>
            <a href="/privacy-policy" className="footer__link">
              Privacy Policy
            </a>
            <a href="/terms" className="footer__link">
              Terms of Service
            </a>
            <a href="/acceptable-use" className="footer__link">
              Acceptable Use
            </a>
            <a href="/refund-policy" className="footer__link">
              Refund Policy
            </a>
            <a href="/cookie-policy" className="footer__link">
              Cookie Policy
            </a>
            <a href="/accessibility" className="footer__link">
              Accessibility
            </a>
            <a href="/licences" className="footer__link">
              Licences
            </a>
            <a href="/dhl-vs-forwarder" className="footer__link">
              Courier vs Forwarder
            </a>
            <a href="/customs-duties" className="footer__link">
              Customs &amp; Duties
            </a>
            <a href="/shop-from-india" className="footer__link">
              Shop From India
            </a>
            <a href="/inspection" className="footer__link">
              Inspection
            </a>
            <a href="/how-it-works" className="footer__link">
              How It Works
            </a>
            <a href="/fees" className="footer__link">
              Fees
            </a>
            <CookieSettingsButton className="footer__link" />
          </div>
        </div>
      </footer>

      {activePlan && (
        <div
          className="plan-dialog"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closePlan();
          }}
        >
          <div
            ref={dialogRef}
            className="plan-dialog__panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="plan-dialog-title"
          >
            <div className="plan-dialog__head">
              <div>
                <span className="micro-label">{activePlan.code}</span>
                <h2 id="plan-dialog-title" className="plan-dialog__title">
                  {activePlan.name}
                </h2>
              </div>
              <button
                type="button"
                className="plan-dialog__close"
                onClick={closePlan}
                aria-label="Close fee details"
              >
                <svg
                  viewBox="0 0 16 16"
                  width="16"
                  height="16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
                </svg>
              </button>
            </div>

            <p className="plan-dialog__price">
              {activePlan.price}
              <span>{activePlan.unit}</span>
            </p>
            <p className="plan-dialog__description">{activePlan.description}</p>

            <ul className="plan-dialog__features">
              {activePlan.features.map((feature) => (
                <li key={feature}>
                  <span aria-hidden="true">
                    <Check />
                  </span>
                  {feature}
                </li>
              ))}
            </ul>

            <div className="plan-dialog__actions">
              <Link
                href={requestHref()}
                className="btn btn--primary plan-dialog__cta"
                onClick={closePlan}
              >
                Start a request
                <ArrowUpRight />
              </Link>
              <button type="button" className="text-link" onClick={closePlan}>
                Compare fees again
              </button>
            </div>
            <p className="mono-note plan-dialog__note">
              Nothing is charged until you approve the quote.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
