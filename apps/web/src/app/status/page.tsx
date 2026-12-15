import type { Metadata } from "next";
import Link from "next/link";

import { siteConfig } from "@/config/site";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LocaleSwitcher from "@/components/i18n/LocaleSwitcher";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";
import { readDeploymentSignals } from "@/lib/deploymentSignals";
import { readHealthHistory } from "@/lib/healthHistory";
import { isPubliclyDegraded } from "@/lib/publicStatus";
import { buildPublicStatus } from "@/lib/publicStatus";
import { resolveLocale } from "@/i18n/server";
import { translator } from "@/i18n/translate";

// Render per request, never at build time. Without this Next prerendered the page,
// which baked the build machine's answer into static HTML: no Firestore, no Redis
// and no Worker context at build time meant every visitor got the pessimistic
// fallback, with nothing in the runtime logs to show it was happening.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = translator(await resolveLocale());

  return {
    alternates: { canonical: canonicalUrl("/status") },
    robots: INDEX_ROBOTS,
    title: t("status.title"),
    description: t("status.description"),
  };
}

/**
 * Public status page.
 *
 * It renders one automated check, taken when the page loads, plus the hourly
 * samples of the last 24 hours. That shape is the honest one: this app has no
 * incident log and no SLO measurement, so it does not print a percentage, a graph
 * or a "last 90 days" bar — all of which would imply measurement that does not
 * exist.
 *
 * Two things it deliberately does not do:
 *
 *  - It never shows operator detail (release, source maps, App Check, Redis).
 *    Those live on `/admin/status`, where the audience is the operator.
 *  - It does not announce a permanent outage for a feature that is not built
 *    yet. The carrier feed is unconfigured, so health says `degraded`; here that
 *    component reads "not available yet" and is excluded from the verdict.
 *
 * `docs/COMPLIANCE-WEB.md` applies to this page: no claim is made that the
 * operator cannot stand behind, and the wording is checked by tests in
 * `src/lib/publicStatus.test.ts`.
 *
 * This is the first translated page (`docs/I18N.md`). The locale comes from a
 * cookie, so the route is per-request — which it already was. `<main lang>` marks
 * the language for a screen reader without making the root layout dynamic: the
 * 84 prerendered pages keep `<html lang="en">` and are still English.
 */
export default async function StatusPage() {
  const locale = await resolveLocale();
  const t = translator(locale);

  // In-process, not a subrequest: a Worker cannot fetch its own hostname, and the
  // first version of this page rendered its "unavailable" fallback for exactly
  // that reason while the tests and the build all passed.
  const status = buildPublicStatus(await readDeploymentSignals(), locale);
  const { snapshots } = await readHealthHistory(24);
  // Counted here rather than from the stored status: the placeholder tracking
  // feed makes the internal verdict "degraded" every hour, and this page tells the
  // customer that service is not yet available rather than that it is broken.
  const checks = snapshots.length;
  const degradedChecks = snapshots.filter(isPubliclyDegraded).length;

  const banner =
    status.overall === "operational"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100"
      : status.overall === "degraded"
        ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100"
        : "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100";

  const dot =
    status.overall === "operational"
      ? "bg-emerald-500"
      : status.overall === "degraded"
        ? "bg-amber-500"
        : "bg-red-500";

  return (
    // `lang` on the content root, not on <html>: the root layout cannot read a
    // cookie without turning every prerendered page dynamic, and a language
    // override on the subtree is what WCAG 3.1.2 asks for anyway.
    <main lang={locale} className="min-h-screen bg-gray-50 dark:bg-gray-950">
      {/* Structured data stays in English on purpose: it describes the canonical
          page to a search engine, and the English text is the canonical text. */}
      <JsonLd
        data={[
          webPageSchema({
            path: "/status",
            name: "Service status",
            description:
              "Current operating state of the ShipIN website, checkout, request updates and shipment tracking.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Service status", path: "/status" },
          ]),
        ]}
      />

      <header className="border-b border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="text-sm text-gray-500 underline-offset-4 hover:underline dark:text-gray-400"
          >
            ← {t("status.back", { name: siteConfig.name })}
          </Link>
          <h1 className="mt-4 text-3xl font-bold text-gray-900 dark:text-gray-100">
            {t("status.title")}
          </h1>
          <p className="mt-3 max-w-2xl text-gray-600 dark:text-gray-400">
            {t("status.intro")}
          </p>
          <div className="mt-6">
            <LocaleSwitcher locale={locale} label={t("locale.label")} />
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <div
          className={`flex items-center gap-3 rounded-xl border p-5 ${banner}`}
          role="status"
          aria-live="polite"
        >
          <span
            aria-hidden="true"
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`}
          />
          <p className="text-base font-medium">{status.headline}</p>
        </div>

        {checks > 0 ? (
          <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
            {t("status.history", { degraded: degradedChecks, checks })}
          </p>
        ) : null}

        <ul className="mt-6 space-y-3">
          {status.components.map((component) => (
            <li
              key={component.id}
              className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-medium text-gray-900 dark:text-gray-100">
                  {component.name}
                </h2>
                <span
                  className={`text-xs font-medium uppercase tracking-wide ${
                    component.state === "operational"
                      ? "text-emerald-700 dark:text-emerald-400"
                      : component.state === "degraded"
                        ? "text-amber-700 dark:text-amber-400"
                        : component.state === "coming_soon"
                          ? "text-gray-500 dark:text-gray-400"
                          : "text-red-700 dark:text-red-400"
                  }`}
                >
                  {component.state === "coming_soon"
                    ? t("status.state.comingSoon")
                    : component.state === "operational"
                      ? t("status.state.operational")
                      : component.state === "degraded"
                        ? t("status.state.degraded")
                        : t("status.state.disrupted")}
                </span>
              </div>
              <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
                {component.summary}
              </p>
            </li>
          ))}
        </ul>

        <div className="mt-8 rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-600 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-400">
          <h2 className="font-medium text-gray-900 dark:text-gray-100">
            {t("status.about.title")}
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-5">
            <li>{t("status.about.live")}</li>
            <li>{t("status.about.noSla")}</li>
            <li>{t("status.about.broken")}</li>
          </ul>
          <p className="mt-4">
            {t("status.report")}{" "}
            <a
              className="underline underline-offset-4"
              href={`mailto:${siteConfig.contact.email}`}
            >
              {siteConfig.contact.email}
            </a>
          </p>
        </div>
      </section>
    </main>
  );
}
