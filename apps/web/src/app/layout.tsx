import type { Metadata, Viewport } from "next";
import {
  Bricolage_Grotesque,
  Geist,
  Geist_Mono,
  Noto_Sans_Devanagari,
} from "next/font/google";
import { Suspense } from "react";
import "./globals.css";

import ThemeProvider from "@/components/ThemeProvider";
import AuthRedirectHandler from "@/components/AuthRedirectHandler";
import CookieBanner from "@/components/CookieBanner";
import GlobalGuards from "@/components/GlobalGuards";
import ClientErrorReporter from "@/components/ClientErrorReporter";
import JsonLd from "@/components/seo/JsonLd";
import { organizationSchema, websiteSchema } from "@/lib/seo/structuredData";
import { Toaster } from "sonner";
import { siteConfig } from "@/config/site";
import { NOINDEX_ROBOTS } from "@/config/seo";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * Display face shared by the landing page, the public marketing pages and the
 * signed-in app. Self-hosted at build time by next/font like the other faces,
 * so it adds no runtime request to Google (docs/COMPLIANCE-WEB.md §1).
 */
const bricolage = Bricolage_Grotesque({
  variable: "--font-display",
  subsets: ["latin"],
  display: "swap",
});

/**
 * Devanagari for Hindi, self-hosted at build time like the Latin faces — the
 * same reason as the comment in <head>: nothing may be fetched from Google at
 * runtime.
 *
 * `preload: false` and second place in the font stack: an English page never
 * downloads it, because the browser only falls through to it for glyphs Geist
 * does not have. A Hindi page gets a consistent face instead of whatever
 * Devanagari the visitor's OS happens to ship.
 */
const notoDevanagari = Noto_Sans_Devanagari({
  variable: "--font-devanagari",
  subsets: ["devanagari"],
  weight: ["400", "500", "700"],
  preload: false,
});

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: {
    default: siteConfig.name,
    template: `%s | ${siteConfig.name}`,
  },
  description: siteConfig.description,
  keywords: [
    "international shipping",
    "package forwarding",
    "shopping forwarding",
    "India to worldwide",
    "customs clearance",
    "package consolidation",
  ],
  authors: [{ name: "ShipIN" }],
  creator: "ShipIN",
  publisher: "ShipIN",
  // Private by default: a page must opt in with INDEX_ROBOTS, which keeps the
  // meta tag in step with the proxy's X-Robots-Tag instead of contradicting it.
  robots: NOINDEX_ROBOTS,
  openGraph: {
    type: "website",
    locale: "en_US",
    url: siteConfig.url,
    siteName: siteConfig.name,
    title: siteConfig.name,
    description: siteConfig.description,
    images: [
      {
        url: siteConfig.ogImage,
        width: 1200,
        height: 630,
        alt: "ShipIN - International Shipping Forwarding Platform",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: siteConfig.name,
    description: siteConfig.description,
    images: [siteConfig.ogImage],
    creator: siteConfig.twitterHandle,
  },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/favicon-32x32.png",
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  manifest: "/manifest.json",
  // Google Search Console verification. Set NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
  // to the `google-site-verification=<token>` value from the Search Console
  // meta-tag method; absent, the property is simply omitted and DNS or HTML-
  // file verification methods are unaffected.
  ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
    ? {
        verification: {
          google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION,
        },
      }
    : {}),
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#1a1a2e" },
  ],
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      data-scroll-behavior="smooth"
      className={`${geistSans.variable} ${geistMono.variable} ${notoDevanagari.variable} ${bricolage.variable} h-full antialiased`}
    >
      <head>
        {/*
         * No preconnect to Google. The fonts are self-hosted at build time by
         * `next/font/google`, so nothing is fetched from Google at runtime -
         * but a preconnect would still open a connection and hand Google the
         * visitor's IP, which is exactly what LG München penalised
         * (3 O 17493/20, 2022) when a site loaded fonts from Google. The
         * preconnects were removed for that reason; the CSP no longer allows
         * the font origins either, so a reintroduced <link> fails visibly.
         *
         * The PayPal hint stays: the SDK is loaded on checkout, and the
         * connection is one the customer's own payment made necessary.
         */}
        <link rel="dns-prefetch" href="https://www.paypal.com" />
      </head>
      <body className="min-h-full flex flex-col">
        {/*
         * Brand entity on every page: the Organization and WebSite nodes live in
         * the root layout so they are present on the landing page, the corridor
         * guides, the legal pages and the private app alike. A crawler reading
         * any page resolves the `publisher` / `isPartOf` `@id`s in the page-level
         * WebPage/FAQPage/HowTo nodes back to this single organization.
         */}
        <JsonLd data={[organizationSchema(), websiteSchema()]} />
        <ThemeProvider>
          <Suspense fallback={null}>
            <AuthRedirectHandler />
          </Suspense>
          {children}
        </ThemeProvider>

        <GlobalGuards />

        <Toaster
          position="top-right"
          richColors
          closeButton
          expand
          visibleToasts={4}
          toastOptions={{
            duration: 4000,
            className: "rounded-2xl",
          }}
        />

        <CookieBanner />
        <ClientErrorReporter />
      </body>
    </html>
  );
}
