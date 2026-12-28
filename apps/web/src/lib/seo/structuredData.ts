/**
 * JSON-LD builders for the public pages.
 *
 * Search engines read structured data from the prerendered HTML, so these are
 * plain objects rendered by a server component (`@/components/seo/JsonLd`).
 * The builders deliberately omit `@context`: the emitter adds it once and
 * wraps several nodes in an `@graph`, which is what Google recommends instead
 * of repeating `@context` in every script block.
 *
 * Everything here is derived from `siteConfig`, so a domain change (the app
 * used to advertise `shipin.co`, which answers 410 Gone) cannot leave a stale
 * URL behind in the markup.
 */
import { canonicalUrl } from "@/config/seo";
import { siteConfig } from "@/config/site";

export type JsonLdNode = Record<string, unknown>;

/** Canonical, slash-normalised origin used for every `@id` in the graph. */
const SITE_URL = canonicalUrl("/");
const ORGANIZATION_ID = `${SITE_URL}/#organization`;
const WEBSITE_ID = `${SITE_URL}/#website`;

/** The company behind the site: name, logo, postal address and support contact. */
export function organizationSchema(): JsonLdNode {
  return {
    "@type": "Organization",
    "@id": ORGANIZATION_ID,
    name: "ShipIN",
    legalName: "ShipIN Logistics",
    url: SITE_URL,
    logo: `${SITE_URL}/icons/icon-512.png`,
    image: `${SITE_URL}${siteConfig.ogImage}`,
    description: siteConfig.description,
    email: siteConfig.contact.email,
    telephone: siteConfig.contact.phone,
    // Official social profiles. `sameAs` is what ties this organisation to the
    // profiles answer engines and users search for; a dead handle is worse than
    // none, so only profiles that are actually maintained belong here.
    sameAs: [siteConfig.social.twitter, siteConfig.social.github],
    address: {
      "@type": "PostalAddress",
      // Registered business address. The consolidation hub is in Mumbai; the
      // legal/contact address on the policy pages is Visakhapatnam.
      addressLocality: "Visakhapatnam",
      addressRegion: "Andhra Pradesh",
      addressCountry: "IN",
    },
    contactPoint: [
      {
        "@type": "ContactPoint",
        contactType: "customer support",
        email: siteConfig.contact.email,
        telephone: siteConfig.contact.phone,
        areaServed: "Worldwide",
        availableLanguage: ["en"],
      },
    ],
    // Entity signals for search and answer engines: what this organisation is
    // an authority on, phrased as topics not slogans.
    knowsAbout: [
      "Parcel forwarding from India",
      "International shipping from India",
      "Package inspection and consolidation",
      "Import customs and duties",
      "Cross-border shopping",
    ],
    areaServed: [{ "@type": "Place", name: "Worldwide" }],
  };
}

/**
 * The site itself, tied to the organization. No `potentialAction`
 * SearchAction: tracking needs a shipped parcel's ID, so there is no useful
 * server-rendered search endpoint to advertise.
 */
export function websiteSchema(): JsonLdNode {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    url: SITE_URL,
    name: siteConfig.name,
    description: siteConfig.description,
    inLanguage: "en",
    publisher: { "@id": ORGANIZATION_ID },
  };
}

/** What ShipIN sells, so the landing page can surface as a service, not just a page. */
export function serviceSchema(): JsonLdNode {
  return {
    "@type": "Service",
    "@id": `${SITE_URL}/#service`,
    name: "International shopping and parcel forwarding",
    serviceType: "Parcel forwarding",
    url: SITE_URL,
    description:
      "Buy from Indian stores through ShipIN, have each parcel inspected and consolidated in Mumbai, then forwarded internationally with an upfront quote before purchase.",
    provider: { "@id": ORGANIZATION_ID },
    areaServed: [
      { "@type": "Country", name: "India" },
      { "@type": "Place", name: "Worldwide" },
    ],
  };
}

/** A single public page, linked back to the site node. */
export function webPageSchema({
  path,
  name,
  description,
  dateModified,
  dateCreated,
}: {
  path: string;
  name: string;
  description: string;
  dateModified?: string;
  dateCreated?: string;
}): JsonLdNode {
  const url = canonicalUrl(path);

  return {
    "@type": "WebPage",
    "@id": url,
    url,
    name,
    description,
    inLanguage: "en",
    isPartOf: { "@id": WEBSITE_ID },
    about: { "@id": ORGANIZATION_ID },
    publisher: { "@id": ORGANIZATION_ID },
    ...(dateModified ? { dateModified } : {}),
    ...(dateCreated ? { dateCreated } : {}),
  };
}

/** The trust/about page, tied to the organisation it describes. */
export function aboutPageSchema({
  path,
  name,
  description,
  dateModified,
}: {
  path: string;
  name: string;
  description: string;
  dateModified?: string;
}): JsonLdNode {
  return {
    ...webPageSchema({ path, name, description, dateModified }),
    "@type": "AboutPage",
    mainEntity: { "@id": ORGANIZATION_ID },
  };
}

/** Question/answer markup; must mirror the visible FAQ on the same page. */
export function faqPageSchema(
  path: string,
  faqs: readonly { question: string; answer: string }[]
): JsonLdNode {
  return {
    "@type": "FAQPage",
    "@id": `${canonicalUrl(path)}#faq`,
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: { "@type": "Answer", text: faq.answer },
    })),
  };
}

/** Step-by-step markup for the how-it-works page. */
export function howToSchema({
  path,
  name,
  description,
  steps,
}: {
  path: string;
  name: string;
  description: string;
  steps: readonly { name: string; text: string }[];
}): JsonLdNode {
  return {
    "@type": "HowTo",
    "@id": `${canonicalUrl(path)}#howto`,
    name,
    description,
    step: steps.map((step, index) => ({
      "@type": "HowToStep",
      position: index + 1,
      name: step.name,
      text: step.text,
    })),
  };
}

/** Home > current page, for the breadcrumb Google shows under a result. */
export function breadcrumbSchema(
  trail: readonly { name: string; path: string }[]
): JsonLdNode {
  return {
    "@type": "BreadcrumbList",
    itemListElement: trail.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: canonicalUrl(crumb.path),
    })),
  };
}

/**
 * Serialises one node, or several as a single `@graph`, for a
 * `<script type="application/ld+json">` block.
 *
 * `<` is escaped to `\u003c`: a `</script>` inside any string (a description,
 * an address) would otherwise close the element and drop the rest of the
 * markup into the page. JSON parsers read the escape back as plain text.
 */
export function serializeJsonLd(
  data: JsonLdNode | readonly JsonLdNode[]
): string {
  const payload: JsonLdNode = Array.isArray(data)
    ? { "@context": "https://schema.org", "@graph": data }
    : { "@context": "https://schema.org", ...data };

  return JSON.stringify(payload).replace(/</g, "\\u003c");
}
