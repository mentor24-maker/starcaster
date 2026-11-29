import { NOT_FOUND_PAGE_SLUG } from "@/components/BuilderPublicSitePage";
import {
  createDefaultBackgroundSettings,
  createDefaultTheme,
  createEmptyModule,
  createEmptySection,
  type BuilderPageRecord,
  type BuilderTemplateModule,
  type BuilderTemplateSection,
  type BuilderThemeSummary,
} from "@/lib/builder-template";
import { makePageLink } from "@/lib/page-link";

/**
 * A ready-made Page Not Found page for a site that has none (SC-932).
 *
 * Since SC-929 a wrong address on a site shows the page published at
 * `page-not-found`, and a site without one shows a plain "Page not found."
 * line. Nothing told anyone that address existed, so Builder › Pages now says
 * so, and makes a starting page in one click. Two things live here, both
 * testable without a browser: WHEN the notice shows, and WHAT the page holds.
 */

export const NOT_FOUND_PAGE_NAME = "Page Not Found";
export const NOT_FOUND_PAGE_HEADING = "Page not found";
export const NOT_FOUND_PAGE_MESSAGE = "Sorry, we couldn't find the page you were looking for.";
export const NOT_FOUND_PAGE_BUTTON_LABEL = "Back to home";

/** A page's address as the public site compares it: no slashes, any case. */
function addressOf(slug: unknown): string {
  return String(slug ?? "").trim().replace(/^\/+|\/+$/g, "").toLowerCase();
}

/**
 * What Builder › Pages says about the project's Page Not Found page.
 *
 * - `missing`: no page holds the address. Offer to create one.
 * - `hidden`: a page holds it, but visitors cannot see it (Draft or Private).
 *   Never offer to create — a second page would clash on the address — so
 *   offer to open that one, and say what to change.
 * - `visible`: a Public page holds it. No notice.
 */
export type NotFoundPageOffer =
  | { kind: "missing"; showNotice: true }
  | { kind: "hidden"; showNotice: true; page: BuilderPageRecord; visibility: "draft" | "private" }
  | { kind: "visible"; showNotice: false; page: BuilderPageRecord };

/**
 * Draft / Private / Public, read the same way as `pageVisibilityFromRecord`
 * in builder-page-list.tsx (the test holds the two together). Read here
 * directly because that file imports this one.
 */
function visibilityOf(page: BuilderPageRecord): "draft" | "private" | "public" {
  if (page.isPublished === false) return "draft";
  if (page.isPrivate === true) return "private";
  return "public";
}

/**
 * Pages in, which case out. The address must match exactly — a page at
 * `page-not-found-old` does not count. Matching ignores case and slashes,
 * because the public site's address matching does.
 */
export function decideNotFoundPageOffer(pages: readonly BuilderPageRecord[]): NotFoundPageOffer {
  const holders = pages.filter((page) => addressOf(page.slug) === NOT_FOUND_PAGE_SLUG);
  const visible = holders.find((page) => visibilityOf(page) === "public");
  if (visible) return { kind: "visible", showNotice: false, page: visible };
  const hidden = holders[0];
  if (hidden) {
    const visibility = visibilityOf(hidden) === "private" ? "private" : "draft";
    return { kind: "hidden", showNotice: true, page: hidden, visibility };
  }
  return { kind: "missing", showNotice: true };
}

/**
 * The site's home page: the page at the empty address, else one at `home`
 * (the public site answers its root with either). Null when there is none.
 */
export function findHomePage(pages: readonly BuilderPageRecord[]): BuilderPageRecord | null {
  return (
    pages.find((page) => addressOf(page.slug) === "") ??
    pages.find((page) => addressOf(page.slug) === "home") ??
    null
  );
}

/**
 * Where "Back to home" goes. By the home page's id where there is one, so the
 * button keeps working if that page's address ever changes (CLAUDE.md
 * landmine 19); a site with no home page gets the plain root address.
 */
export function notFoundHomeHref(pages: readonly BuilderPageRecord[]): string {
  const home = findHomePage(pages);
  return home?.id ? makePageLink(home.id, "/") : "/";
}

function centered(module: BuilderTemplateModule): BuilderTemplateModule {
  return { ...module, settings: { ...module.settings, alignment: "center" } };
}

/**
 * The page body: one section holding a heading, one line of text and a
 * button back to the home page. Colours are left blank so every piece follows
 * the site's theme rather than arriving in fixed default colours.
 */
export function buildNotFoundPageSections(pages: readonly BuilderPageRecord[]): BuilderTemplateSection[] {
  const heading = createEmptyModule("heading", "main");
  const text = createEmptyModule("text", "main");
  const button = createEmptyModule("button", "main");

  const buttonSettings: Record<string, string> = { ...button.settings, href: notFoundHomeHref(pages) };
  // Blank, not the factory's fixed blues: a button with no colour picked
  // follows the theme's button colours on the live site.
  for (const key of ["buttonColor", "buttonHoverColor", "textColor", "textHoverColor", "borderColor"]) {
    delete buttonSettings[key];
  }

  const section = createEmptySection("single");
  return [
    {
      ...section,
      title: "Page not found",
      alignment: "center",
      paddingTop: "80",
      paddingBottom: "80",
      modules: [
        centered({
          ...heading,
          name: "Heading",
          text: NOT_FOUND_PAGE_HEADING,
          settings: { ...heading.settings, level: "h1", textAlign: "center" },
        }),
        centered({
          ...text,
          name: "Message",
          text: `<p style="text-align: center">${NOT_FOUND_PAGE_MESSAGE}</p>`,
          settings: { ...text.settings, textAlign: "center" },
        }),
        centered({
          ...button,
          name: "Back to home",
          text: NOT_FOUND_PAGE_BUTTON_LABEL,
          settings: buttonSettings,
        }),
      ],
    },
  ];
}

/**
 * The body sent to the ordinary page-create route (`POST /api/admin/pages`).
 * A DRAFT, at the not-found address, wearing the project's default theme —
 * the first theme in the list, which is the order the themes store returns
 * (default first) and the theme a New Page shows. No theme: the same default
 * a New Page gets.
 */
export function buildNotFoundPageCreateBody(
  pages: readonly BuilderPageRecord[],
  defaultTheme: BuilderThemeSummary | null | undefined
): Record<string, unknown> {
  const baseTheme = createDefaultTheme();
  return {
    name: NOT_FOUND_PAGE_NAME,
    slug: NOT_FOUND_PAGE_SLUG,
    templateKind: "modular",
    themeId: defaultTheme?.id || undefined,
    isPublished: false,
    isPrivate: false,
    pageBackground: createDefaultBackgroundSettings(),
    theme: defaultTheme?.typography ? { ...baseTheme, typography: defaultTheme.typography } : baseTheme,
    layoutSections: buildNotFoundPageSections(pages),
  };
}

/**
 * WHEN the notice on Builder › Pages reads the pages again (SC-932 rework).
 *
 * The vanilla table beside it announces nothing, but after every change to a
 * page (publish, delete, visibility, create, clone) it re-reads its list from
 * `/api/builder/landing-pages`, and it does NOT on a filter, a sort or a
 * select-all, which redraw from memory. So a fresh read of that address is the
 * signal, and a table redraw is not: watching redraws made typing "tennis" in
 * the filter download every page twelve times.
 *
 * The notice reads the same address itself, so its own reads carry this tag
 * (the server ignores the query) and are told apart here; otherwise each read
 * would set off the next.
 */
export const NOT_FOUND_NOTICE_READ_TAG = "reader=not-found-notice";

/** The notice's own read of the page list, tagged so it is never mistaken for the table's. */
export const NOT_FOUND_NOTICE_PAGES_URL = `/api/admin/pages?${NOT_FOUND_NOTICE_READ_TAG}`;

/** Is this fetched address the vanilla table re-reading its pages (not the notice, not another route)? */
export function isPageListReread(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url, "http://localhost");
  } catch {
    return false;
  }
  if (parsed.pathname !== "/api/builder/landing-pages") return false;
  const [tagKey, tagValue] = NOT_FOUND_NOTICE_READ_TAG.split("=");
  return parsed.searchParams.get(tagKey) !== tagValue;
}
