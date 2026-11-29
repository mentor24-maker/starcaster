import { describe, expect, it } from "vitest";
import {
  NOT_FOUND_PAGE_SLUG,
  pickPublicPageView,
  wantsNotFoundPage,
  type PublicPageLoad,
} from "./BuilderPublicSitePage";

/**
 * SC-929: a wrong address on a client site used to show "Coming soon." on a
 * white screen. It now shows the site's own Page Not Found page (the page at
 * the address `page-not-found`), or a plain "Page not found." when the site
 * has none — while an empty site's home page and a failed request keep the
 * old "Coming soon.".
 */

type P = { id: string };
const PAGE: PublicPageLoad<P> = { kind: "page", page: { id: "about" } };
const NOT_FOUND_PAGE: PublicPageLoad<P> = { kind: "page", page: { id: "nf" } };
const MISSING: PublicPageLoad<P> = { kind: "not-found" };
const FAILED: PublicPageLoad<P> = { kind: "unavailable" };

describe("pickPublicPageView", () => {
  it("shows the page asked for, not marked as not-found", () => {
    expect(pickPublicPageView("about", PAGE, null)).toEqual({ kind: "page", page: { id: "about" }, notFound: false });
  });

  it("shows the site's own not-found page at a wrong address", () => {
    expect(pickPublicPageView("no-such-page-xyz", MISSING, NOT_FOUND_PAGE)).toEqual({
      kind: "page",
      page: { id: "nf" },
      notFound: true,
    });
  });

  it("shows a plain 'Page not found.' when the site has no not-found page", () => {
    expect(pickPublicPageView("no-such-page-xyz", MISSING, MISSING)).toEqual({ kind: "not-found-message" });
  });

  it("shows the plain message when the not-found page itself could not be read", () => {
    expect(pickPublicPageView("no-such-page-xyz", MISSING, FAILED)).toEqual({ kind: "not-found-message" });
  });

  it("keeps 'Coming soon.' at the home address of a site with no home page", () => {
    expect(pickPublicPageView("", MISSING, NOT_FOUND_PAGE)).toEqual({ kind: "coming-soon" });
  });

  it("does not call a failed request a wrong address", () => {
    expect(pickPublicPageView("about", FAILED, NOT_FOUND_PAGE)).toEqual({ kind: "coming-soon" });
  });

  it("shows the home page when there is one", () => {
    expect(pickPublicPageView("", PAGE, null)).toEqual({ kind: "page", page: { id: "about" }, notFound: false });
  });
});

describe("wantsNotFoundPage", () => {
  it("asks for the not-found page only at a wrong, non-home address", () => {
    expect(wantsNotFoundPage("no-such-page-xyz", MISSING)).toBe(true);
    expect(wantsNotFoundPage("", MISSING)).toBe(false);
    expect(wantsNotFoundPage("about", PAGE)).toBe(false);
    expect(wantsNotFoundPage("about", FAILED)).toBe(false);
  });

  it("does not ask again when the missing page IS the not-found address", () => {
    expect(wantsNotFoundPage(NOT_FOUND_PAGE_SLUG, MISSING)).toBe(false);
  });
});
