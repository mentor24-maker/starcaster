"use client";

import { useEffect, useRef, useState } from "react";
import { BuilderTemplatePreview } from "@/components/builder-template-preview";
import {
  builderThemeToCrmPalette,
  buildBuilderThemeStyles,
  coerceThemeShellBackgroundSource,
  mergeCrmThemePalette,
  type BuilderThemeStyles,
  type CrmThemePalette,
  type ThemeShellBackgroundSource,
} from "@/components/builder/builder-utils";
import { BuilderViewportShellLayout } from "@/components/builder/builder-viewport-shell-layout";
import { SiteBackToTop } from "@/components/site-back-to-top";
import {
  createDefaultBackgroundSettings,
  createDefaultTheme,
  normalizeBuilderDocument,
  resolveRenderTheme,
} from "@/lib/builder-template";
import {
  ADMIN_LOGIN_PATH,
  adminCornerLink,
  AUTH_CHECK_UNAVAILABLE_MESSAGE,
  getAdminAuthHeaders,
  isAuthCheckUnavailable,
  isAdminNavCookieSet,
  redirectAfterAdminLogout,
} from "@/lib/public-admin-session";
import { starcasterScopedHeaders, unwrapEnvelope } from "@/lib/adapters/starcaster-app";
import { isPrivateSiteSlug } from "@/lib/public-site-page-slugs";
import { filterPublicSections } from "@/lib/public-site-sections";
import { SiteSkipLink, pickPageSkipLinkTarget } from "@/components/site-skip-link";
import { withSectionLineage } from "@/lib/skip-link-target";
import { registerImageRenditionMap } from "@/lib/image-renditions";
import { readSiteWideBugReport, type SiteWideBugReport } from "@/components/builder/builder-bug-report-module";

/**
 * The live theme record the server attaches to each page
 * (`enrichPagesWithThemeShell`). It has always carried `typography`; nothing
 * read it until 2026-08-15, which is why a themed page rendered live colours
 * and frozen type.
 */
type SiteThemeShell = ThemeShellBackgroundSource & BuilderThemeStyles & { typography?: unknown };

type SitePage = {
  name: string;
  slug: string;
  /** The page's id; News Headlines asks the server for its own headlines by it (SC-1113). */
  id?: string;
  pageBackground: ReturnType<typeof createDefaultBackgroundSettings>;
  theme: ReturnType<typeof normalizeBuilderDocument>["theme"];
  layoutSections: ReturnType<typeof normalizeBuilderDocument>["layoutSections"];
  /** Page-level switches (Back to top, SC-864). Absent = all off. */
  pageOptions?: ReturnType<typeof normalizeBuilderDocument>["pageOptions"];
  projectId?: string;
  primaryColor?: string;
  secondaryColor?: string;
  backgroundColor?: string;
  accentColor?: string;
  themeId?: string;
  themeShell?: SiteThemeShell | null;
  /**
   * Page id → current slug for the pages this one links to by reference
   * (lib/pageLinkAddresses.js). Sent beside the page, not inside it.
   */
  pageAddresses?: Record<string, string> | null;
  /**
   * The Bug Report module set to "Every page of the site" (SC-804), which the
   * server picks from the published pages and sends beside the page. Null when
   * none is site-wide, or when the server could not tell: then each page shows
   * only its own module, exactly as before the setting existed.
   */
  siteWideBugReport?: SiteWideBugReport | null;
};

function readPageAddresses(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, string>;
}

function mapSitePageRecord(page: Record<string, unknown>): SitePage {
  const doc = normalizeBuilderDocument(page);
  const themeShellRaw = page.themeShell;
  return {
    id: String(page.id ?? "").trim(),
    name: String(page.name ?? "").trim(),
    slug: String(page.slug ?? "").trim(),
    pageBackground: doc.pageBackground,
    theme: doc.theme,
    // Lineage back on, so the skip link can see a shared header (SC-857).
    layoutSections: withSectionLineage(page, doc.layoutSections),
    // A page record carries its switches as `pageOptions` beside the sections.
    pageOptions: doc.pageOptions,
    projectId: String(page.projectId ?? page.project_id ?? ""),
    primaryColor: String(page.primaryColor ?? page.primary_color ?? ""),
    secondaryColor: String(page.secondaryColor ?? page.secondary_color ?? ""),
    backgroundColor: String(page.backgroundColor ?? page.background_color ?? ""),
    accentColor: String(page.accentColor ?? page.accent_color ?? ""),
    themeId: String(page.themeId ?? page.theme_id ?? ""),
    themeShell:
      themeShellRaw && typeof themeShellRaw === "object" && !Array.isArray(themeShellRaw)
        ? (themeShellRaw as SiteThemeShell)
        : null,
  };
}

function pageThemePalette(page: SitePage) {
  return {
    primaryColor: String(page.primaryColor || "").trim(),
    secondaryColor: String(page.secondaryColor || "").trim(),
    backgroundColor: String(page.backgroundColor || "").trim(),
    accentColor: String(page.accentColor || "").trim(),
  };
}

/**
 * Which theme this page paints type with. Exported so the choice is testable on
 * its own — the component around it needs a browser and a session, and this one
 * line is the whole of the behaviour.
 *
 * Typography resolves against the LIVE theme, exactly as the colours already
 * do. The guard matters: `themeShell` falls back to the project's FIRST theme
 * for a page that names none (see enrichPagesWithThemeShell), so handing it
 * straight to the resolver would restyle pages nobody ever themed.
 */
export function pickPageRenderTheme(page: {
  theme: SitePage["theme"];
  themeId?: string;
  themeShell?: SiteThemeShell | null;
  pageBackground?: { mode?: string } | null;
}) {
  return resolveRenderTheme(
    page.theme,
    String(page.themeId || "").trim() ? page.themeShell : null,
    page.pageBackground
  );
}

/**
 * The address a site's own Page Not Found page lives at (SC-929). A project
 * has one when it has published a page with this slug; there is no setting.
 */
export const NOT_FOUND_PAGE_SLUG = "page-not-found";

/**
 * What one request for a page came back with. `not-found` is the server's
 * 404 — the site has no page at that address. `unavailable` is everything
 * else that produced no page (a server error, a network failure, a private
 * page the visitor cannot see): not a wrong address, so never reported as one.
 */
export type PublicPageLoad<P> =
  | { kind: "page"; page: P }
  | { kind: "not-found" }
  | { kind: "unavailable" };

/** What the public site shows for one address. */
export type PublicPageView<P> =
  | { kind: "page"; page: P; notFound: boolean }
  | { kind: "not-found-message" }
  | { kind: "coming-soon" };

/**
 * Whether a wrong address should go on to ask for the site's not-found page.
 * The home address never does (an empty site keeps "Coming soon."), and the
 * not-found address itself never does — asking again would ask for the same
 * missing page.
 */
export function wantsNotFoundPage(slug: string, requested: PublicPageLoad<unknown>): boolean {
  return requested.kind === "not-found" && slug !== "" && slug !== NOT_FOUND_PAGE_SLUG;
}

/**
 * Which of four things an address shows (SC-929): the page asked for; the
 * site's own Page Not Found page; a plain "Page not found." when the site has
 * none; or "Coming soon." — kept for a site with no home page and for a
 * request that failed for some reason other than the page not existing.
 *
 * `slug` is the normalized address ("" for home). `notFoundPage` is the answer
 * for NOT_FOUND_PAGE_SLUG, or null when it was not asked for.
 */
export function pickPublicPageView<P>(
  slug: string,
  requested: PublicPageLoad<P>,
  notFoundPage: PublicPageLoad<P> | null
): PublicPageView<P> {
  if (requested.kind === "page") return { kind: "page", page: requested.page, notFound: false };
  if (requested.kind === "unavailable") return { kind: "coming-soon" };
  if (slug === "") return { kind: "coming-soon" };
  if (notFoundPage?.kind === "page") return { kind: "page", page: notFoundPage.page, notFound: true };
  return { kind: "not-found-message" };
}

function normalizePublicSlug(value: string): string {
  let path = String(value || "").trim().split("?")[0]?.split("#")[0] || "";
  path = path.replace(/\.html$/i, "");
  path = path.replace(/^\/api\/_site\/[^/]+/, "").replace(/^\/_site\/[^/]+/, "");
  if (path === "/_site" || path === "/api/_site") path = "/";
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const pathParam = params?.get("path");
  if (pathParam && (value.includes("/_site/") || value.includes("/api/_site/"))) {
    path = pathParam.replace(/\.html$/i, "");
  }
  const slug = path.replace(/^\//, "").replace(/\/$/, "").toLowerCase();
  return slug === "home" ? "" : slug;
}

function isHomeSlug(slug: string): boolean {
  return slug === "";
}

/**
 * The page at this path, and only that page.
 *
 * This used to fetch every published page and pick one here — 1.36 MB over the
 * wire on a 51-page site to show roughly 30 KB of it, including one copy of the
 * header per page. The server does the picking now.
 *
 * /api/public/pages still exists and still returns everything — the site-search
 * RESULTS module builds its index from every page and genuinely needs them all.
 * It issues that request itself (see SiteSearchResultsPreview) and only loads on
 * a results page; the search FIELD in a menu fetches nothing. So the whole-site
 * payload is now paid by the one page that actually uses it.
 */
async function fetchPublicPage(projectId: string, slug: string): Promise<PublicPageLoad<SitePage>> {
  const res = await fetch(
    `/api/public/page?projectId=${encodeURIComponent(projectId)}&slug=${encodeURIComponent(slug)}`
  );
  // Only a 404 means "this site has no page here". Anything else (a server
  // error, a host that does not belong to the project) is not a wrong address,
  // and must not tell a visitor the page does not exist (SC-929).
  if (res.status === 404) return { kind: "not-found" };
  if (!res.ok) return { kind: "unavailable" };
  const data = await res.json() as { page?: unknown; renditions?: unknown; pageAddresses?: unknown; siteWideBugReport?: unknown };
  // Registered before the page renders so the first paint already picks the
  // right image file rather than swapping it afterwards.
  registerImageRenditionMap(data.renditions);
  if (!data.page || typeof data.page !== "object") return { kind: "not-found" };
  return {
    kind: "page",
    page: {
      ...mapSitePageRecord(data.page as Record<string, unknown>),
      pageAddresses: readPageAddresses(data.pageAddresses),
      siteWideBugReport: readSiteWideBugReport(data.siteWideBugReport),
    },
  };
}

async function fetchPrivatePages(projectId: string): Promise<SitePage[] | "unauthorized" | "unreachable"> {
  const res = await fetch(
    `/api/public/admin-pages?projectId=${encodeURIComponent(projectId)}`,
    { credentials: "include", headers: getAdminAuthHeaders() }
  );
  if (res.status === 401) return "unauthorized";
  if (res.status === 503 && isAuthCheckUnavailable(res.status, await res.clone().json().catch(() => null))) {
    return "unreachable";
  }
  if (!res.ok) return [];
  const data = await res.json() as { pages?: unknown[]; pageAddresses?: unknown; siteWideBugReport?: unknown };
  const pages = Array.isArray(data.pages) ? data.pages : [];
  const pageAddresses = readPageAddresses(data.pageAddresses);
  const siteWideBugReport = readSiteWideBugReport(data.siteWideBugReport);
  return pages.map((p: unknown) => ({ ...mapSitePageRecord(p as Record<string, unknown>), pageAddresses, siteWideBugReport }));
}

function findHomePage(pages: SitePage[]): SitePage | null {
  const emptySlug = pages.find((p) => p.slug === "");
  if (emptySlug) return emptySlug;
  const homeSlug = pages.find((p) => p.slug === "home");
  if (homeSlug) return homeSlug;
  return null;
}

function findPageForPath(pages: SitePage[], pathname: string): SitePage | null {
  if (!pages.length) return null;
  const slug = normalizePublicSlug(pathname);

  if (isHomeSlug(slug)) {
    return findHomePage(pages);
  }

  if (slug) {
    return pages.find((p) => normalizePublicSlug(p.slug) === slug) ?? null;
  }

  return null;
}

type Props = { projectId: string };

export function BuilderPublicSitePage({ projectId }: Props) {
  const [view, setView] = useState<PublicPageView<SitePage>>({ kind: "coming-soon" });
  const page = view.kind === "page" ? view.page : null;
  const [themePalette, setThemePalette] = useState<CrmThemePalette | undefined>(undefined);
  const [themeStyles, setThemeStyles] = useState<BuilderThemeStyles | undefined>(undefined);
  const [themeShellBackground, setThemeShellBackground] = useState<ThemeShellBackgroundSource>(null);
  const [loaded, setLoaded] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  // An admin page whose sign-in could not be checked (SC-980): say so and
  // stay on this address, never the login page and never "unavailable".
  const [signInUnchecked, setSignInUnchecked] = useState(false);
  const [isAdminNav, setIsAdminNav] = useState(false);
  const adminLinkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    setIsAdminNav(isAdminNavCookieSet());
  }, []);

  // Position Admin link just above the language/globe social icon.
  useEffect(() => {
    if (!isAdminNav || !loaded) return;
    const adminEl = adminLinkRef.current;
    if (!adminEl) return;

    function findLangEntry(): HTMLElement | null {
      const imgs = Array.from(
        document.querySelectorAll<HTMLImageElement>(".builder-preview-social-entry img")
      );
      const langImg = imgs.find((img) => /\/language|\/globe/.test(img.getAttribute("src") ?? ""));
      if (!langImg) return null;
      return langImg.closest<HTMLElement>(".builder-preview-social-entry") ?? langImg;
    }

    function reposition() {
      const entry = findLangEntry();
      if (!entry) return;
      const rect = entry.getBoundingClientRect();
      const h = adminEl!.offsetHeight || 24;
      const topVal = rect.top - h - 46;
      adminEl!.style.top = `${topVal}px`;
      adminEl!.style.left = `${rect.left + Math.round((rect.width - (adminEl!.offsetWidth || 54)) / 2)}px`;
      adminEl!.style.bottom = "auto";
      adminEl!.style.right = "auto";
    }

    const timer = setTimeout(reposition, 80);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition);
    };
  }, [isAdminNav, loaded]);

  useEffect(() => {
    if (!projectId) { setLoaded(true); return; }
    const routingPath = window.location.pathname || "/";
    const slug = normalizePublicSlug(routingPath);

    if (slug === "admin-logout") {
      setRedirecting(true);
      void redirectAfterAdminLogout(ADMIN_LOGIN_PATH);
      return;
    }

    const isPrivate = isPrivateSiteSlug(slug);

    const load: Promise<PublicPageView<SitePage>> = isPrivate
      ? fetchPrivatePages(projectId).then((privatePages): PublicPageView<SitePage> => {
          if (privatePages === "unauthorized") {
            setRedirecting(true);
            window.location.href = "/admin-login";
            return { kind: "coming-soon" };
          }
          if (privatePages === "unreachable") {
            setSignInUnchecked(true);
            return { kind: "coming-soon" };
          }
          // Private pages keep their own flow, untouched by SC-929.
          const found = findPageForPath(privatePages, routingPath);
          return pickPublicPageView(slug, found ? { kind: "page", page: found } : { kind: "unavailable" }, null);
        })
      : fetchPublicPage(projectId, slug).then(async (requested) => {
          const notFoundPage = wantsNotFoundPage(slug, requested)
            ? await fetchPublicPage(projectId, NOT_FOUND_PAGE_SLUG).catch((): PublicPageLoad<SitePage> => ({ kind: "unavailable" }))
            : null;
          return pickPublicPageView(slug, requested, notFoundPage);
        });

    load
      .then((next) => setView(next))
      .catch(() => setView({ kind: "coming-soon" }))
      .finally(() => setLoaded(true));
  }, [projectId]);

  useEffect(() => {
    if (!page) {
      setThemePalette(undefined);
      setThemeStyles(undefined);
      setThemeShellBackground(null);
      return;
    }
    const fromPage = pageThemePalette(page);
    const embeddedShell = page.themeShell ?? null;

    if (embeddedShell) {
      const shell = coerceThemeShellBackgroundSource(embeddedShell) ?? embeddedShell;
      setThemePalette(mergeCrmThemePalette(fromPage, builderThemeToCrmPalette(shell)));
      setThemeStyles(buildBuilderThemeStyles(shell));
      setThemeShellBackground(shell);
      return;
    }

    const themeId = String(page.themeId || "").trim();
    const hasPageColors = Boolean(
      fromPage.primaryColor ||
      fromPage.secondaryColor ||
      fromPage.backgroundColor ||
      fromPage.accentColor
    );

    if (!themeId && hasPageColors) {
      setThemePalette(fromPage);
      setThemeStyles(undefined);
      setThemeShellBackground(null);
      return;
    }

    fetch("/api/builder/themes", {
      credentials: "include",
      headers: {
        ...starcasterScopedHeaders(),
        ...(projectId ? { "X-Project-ID": projectId } : {}),
      },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Record<string, unknown> | null) => {
        const themes = (unwrapEnvelope<Array<Record<string, unknown>>>(data ?? {}, "themes") ?? []);
        const match = themeId
          ? themes.find((theme) => String(theme.id || "") === themeId) || themes[0] || null
          : themes[0] || null;
        const shell = coerceThemeShellBackgroundSource(match) ?? match;
        setThemePalette(mergeCrmThemePalette(fromPage, builderThemeToCrmPalette(shell)));
        setThemeStyles(buildBuilderThemeStyles(shell));
        setThemeShellBackground(shell);
      })
      .catch(() => {
        setThemePalette(fromPage);
        setThemeStyles(undefined);
        setThemeShellBackground(null);
      });
  }, [page, projectId]);

  // A wrong address is not a page: keep search engines from listing it
  // (SC-929). The answer code is still 200 — the shell is sent before the
  // browser knows which page this is — so the tag is what tells them.
  const isNotFoundView = view.kind === "not-found-message" || (view.kind === "page" && view.notFound);
  useEffect(() => {
    if (!isNotFoundView) return;
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex";
    meta.setAttribute("data-site-not-found", "");
    document.head.appendChild(meta);
    return () => { meta.remove(); };
  }, [isNotFoundView]);

  if (redirecting) {
    return (
      <div style={{ fontFamily: "sans-serif", padding: "4rem", textAlign: "center", color: "#333" }}>
        <p>Redirecting to sign in…</p>
      </div>
    );
  }

  if (!loaded) {
    return (
      <div style={{ fontFamily: "sans-serif", padding: "4rem", textAlign: "center", color: "#333" }}>
        <p>Loading…</p>
      </div>
    );
  }

  if (signInUnchecked) {
    return (
      <div role="alert" style={{ fontFamily: "sans-serif", padding: "4rem", textAlign: "center", color: "#333" }}>
        <p>{AUTH_CHECK_UNAVAILABLE_MESSAGE}</p>
        <p><button type="button" onClick={() => window.location.reload()}>Try again</button></p>
      </div>
    );
  }

  if (view.kind === "not-found-message") {
    return (
      <div style={{ fontFamily: "sans-serif", padding: "4rem", textAlign: "center" }}>
        <p>Page not found.</p>
        <p><a href="/">Go to the home page</a></p>
      </div>
    );
  }

  if (!page) {
    return (
      <div style={{ fontFamily: "sans-serif", padding: "4rem", textAlign: "center" }}>
        <p>Coming soon.</p>
      </div>
    );
  }

  const slug = normalizePublicSlug(window.location.pathname || "/");

  /** Admin on the public site, Logout inside the admin area. See adminCornerLink. */
  const cornerLink = adminCornerLink(slug, { isAdminNav });

  const sections = isPrivateSiteSlug(slug)
    ? page.layoutSections
    : filterPublicSections(page.layoutSections);

  // The hidden "Skip to content" link (SC-857); no sections, no link.
  const skipLinkTarget = pickPageSkipLinkTarget(sections);

  const effectiveThemeStyles = page.themeShell
    ? buildBuilderThemeStyles(page.themeShell)
    : themeStyles;
  const effectiveTheme = pickPageRenderTheme(page);
  const effectiveThemeShellBackground = coerceThemeShellBackgroundSource(
    page.themeShell ?? themeShellBackground
  );

  return (
    <>
      {/* First focusable thing on the page, before the admin corner link. */}
      <SiteSkipLink target={skipLinkTarget} />
      {cornerLink ? (
        <a
          ref={adminLinkRef}
          href={cornerLink.href}
          className="site-admin-nav-link"
          aria-label={cornerLink.ariaLabel}
        >
          {cornerLink.label}
        </a>
      ) : null}
      <BuilderViewportShellLayout
        className="builder-public-site-layout"
        pageBackground={page.pageBackground}
        themeShellBackground={effectiveThemeShellBackground}
        themeStyles={effectiveThemeStyles}
      >
        <BuilderTemplatePreview
          layoutSections={sections}
          pageBackground={page.pageBackground}
          theme={effectiveTheme}
          themePalette={themePalette ?? pageThemePalette(page)}
          themeStyles={effectiveThemeStyles}
          themeShellBackground={effectiveThemeShellBackground}
          applyThemePageMargins={false}
          suppressShellBackground
          projectId={projectId}
          pageId={page.id}
          pageAddresses={page.pageAddresses}
          siteWideBugReport={page.siteWideBugReport ?? null}
          skipLinkTarget={skipLinkTarget}
          liveSite
        />
      </BuilderViewportShellLayout>
      <SiteBackToTop
        enabled={page.pageOptions?.backToTop === true}
        accentColor={(themePalette ?? pageThemePalette(page)).accentColor || page.themeShell?.accentColor}
      />
    </>
  );
}
