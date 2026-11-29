import { describe, expect, it } from "vitest";
import { NOT_FOUND_PAGE_SLUG } from "@/components/BuilderPublicSitePage";
import type { BuilderPageRecord } from "@/lib/builder-template";
import { parsePageLink } from "@/lib/page-link";
import { pageVisibilityFromRecord } from "./builder-page-list";
import {
  NOT_FOUND_PAGE_BUTTON_LABEL,
  NOT_FOUND_PAGE_HEADING,
  NOT_FOUND_PAGE_MESSAGE,
  NOT_FOUND_PAGE_NAME,
  buildNotFoundPageCreateBody,
  buildNotFoundPageSections,
  NOT_FOUND_NOTICE_PAGES_URL,
  decideNotFoundPageOffer,
  isPageListReread,
  notFoundHomeHref,
} from "./not-found-page-template";

function page(id: string, slug: string, flags: { isPublished?: boolean; isPrivate?: boolean } = {}): BuilderPageRecord {
  return {
    id,
    name: id,
    slug,
    isPublished: flags.isPublished ?? true,
    isPrivate: flags.isPrivate ?? false,
  } as BuilderPageRecord;
}

const PUBLIC = {};
const DRAFT = { isPublished: false };
const PRIVATE = { isPublished: true, isPrivate: true };

describe("decideNotFoundPageOffer (SC-932)", () => {
  it("offers to create one when no page holds the address", () => {
    const offer = decideNotFoundPageOffer([page("home", ""), page("about", "about")]);
    expect(offer).toEqual({ kind: "missing", showNotice: true });
  });

  it("offers to create one for a project with no pages at all", () => {
    expect(decideNotFoundPageOffer([]).kind).toBe("missing");
  });

  it("does not count a page whose address only starts with page-not-found", () => {
    const offer = decideNotFoundPageOffer([page("old", "page-not-found-old"), page("x", "my-page-not-found")]);
    expect(offer.kind).toBe("missing");
  });

  it("names a Draft page and never offers a second one", () => {
    const offer = decideNotFoundPageOffer([page("nf", NOT_FOUND_PAGE_SLUG, DRAFT)]);
    expect(offer.kind).toBe("hidden");
    expect(offer.showNotice).toBe(true);
    if (offer.kind !== "hidden") throw new Error("unreachable");
    expect(offer.page.id).toBe("nf");
    expect(offer.visibility).toBe("draft");
  });

  it("names a Private page as private", () => {
    const offer = decideNotFoundPageOffer([page("nf", NOT_FOUND_PAGE_SLUG, PRIVATE)]);
    expect(offer.kind).toBe("hidden");
    if (offer.kind !== "hidden") throw new Error("unreachable");
    expect(offer.visibility).toBe("private");
  });

  it("shows no notice when a Public page holds the address", () => {
    const offer = decideNotFoundPageOffer([page("nf", NOT_FOUND_PAGE_SLUG, PUBLIC)]);
    expect(offer).toMatchObject({ kind: "visible", showNotice: false });
  });

  it("a Public page wins over a Draft one at the same address", () => {
    const offer = decideNotFoundPageOffer([page("d", NOT_FOUND_PAGE_SLUG, DRAFT), page("p", NOT_FOUND_PAGE_SLUG, PUBLIC)]);
    expect(offer.kind).toBe("visible");
  });

  it("matches the address the way the public site does (case, slashes)", () => {
    expect(decideNotFoundPageOffer([page("nf", "/Page-Not-Found/")]).kind).toBe("visible");
  });

  it("reads Draft / Private / Public exactly as the page list does", () => {
    for (const flags of [PUBLIC, DRAFT, PRIVATE, { isPublished: false, isPrivate: true }]) {
      const record = page("nf", NOT_FOUND_PAGE_SLUG, flags);
      const offer = decideNotFoundPageOffer([record]);
      const listed = pageVisibilityFromRecord(record);
      if (listed === "public") expect(offer.kind).toBe("visible");
      else expect(offer).toMatchObject({ kind: "hidden", visibility: listed });
    }
  });
});

describe("the ready-made page (SC-932)", () => {
  it("is a heading, one line of text and a Back to home button", () => {
    const [section, ...rest] = buildNotFoundPageSections([page("home-id", "")]);
    expect(rest).toHaveLength(0);
    const [heading, text, button, ...more] = section.modules;
    expect(more).toHaveLength(0);
    expect(heading).toMatchObject({ type: "heading", text: NOT_FOUND_PAGE_HEADING });
    expect(heading.settings.level).toBe("h1");
    expect(text.type).toBe("text");
    expect(text.text).toContain(NOT_FOUND_PAGE_MESSAGE);
    expect(button).toMatchObject({ type: "button", text: NOT_FOUND_PAGE_BUTTON_LABEL });
  });

  it("links the button to the home page by its id", () => {
    const [section] = buildNotFoundPageSections([page("about-id", "about"), page("home-id", "")]);
    const button = section.modules.find((module) => module.type === "button")!;
    expect(parsePageLink(button.settings.href)).toMatchObject({ pageId: "home-id", fallback: "/" });
  });

  it("accepts a home page saved at the address 'home'", () => {
    expect(parsePageLink(notFoundHomeHref([page("h", "home")]))?.pageId).toBe("h");
  });

  it("links to / when the project has no home page", () => {
    expect(notFoundHomeHref([page("about-id", "about")])).toBe("/");
  });

  it("leaves the button's colours to the theme", () => {
    const [section] = buildNotFoundPageSections([]);
    const button = section.modules.find((module) => module.type === "button")!;
    for (const key of ["buttonColor", "buttonHoverColor", "textColor", "textHoverColor", "borderColor"]) {
      expect(button.settings[key] ?? "").toBe("");
    }
    expect(section.modules.find((module) => module.type === "heading")!.settings.color ?? "").toBe("");
  });

  it("is created as a Draft at the not-found address, in the default theme", () => {
    const typography = { headingFont: "Lora" } as never;
    const body = buildNotFoundPageCreateBody([], { id: "theme-1", name: "Site", typography });
    expect(body).toMatchObject({
      name: NOT_FOUND_PAGE_NAME,
      slug: NOT_FOUND_PAGE_SLUG,
      themeId: "theme-1",
      isPublished: false,
      isPrivate: false,
    });
    expect((body.theme as { typography: unknown }).typography).toBe(typography);
  });

  it("gets the plain default theme when the project has none", () => {
    const body = buildNotFoundPageCreateBody([], null);
    expect(body.themeId).toBeUndefined();
    expect(body.theme).toBeTruthy();
  });
});

describe("isPageListReread (when the Pages-screen notice reads again)", () => {
  it("counts the vanilla table re-reading its pages, relative or absolute", () => {
    expect(isPageListReread("/api/builder/landing-pages")).toBe(true);
    expect(isPageListReread("https://starcaster.pro/api/builder/landing-pages")).toBe(true);
  });

  it("never counts the notice's own read, so one read cannot set off the next", () => {
    const own = NOT_FOUND_NOTICE_PAGES_URL.replace("/api/admin/pages", "/api/builder/landing-pages");
    expect(isPageListReread(own)).toBe(false);
    expect(isPageListReread(`https://starcaster.pro${own}`)).toBe(false);
  });

  it("ignores every other address, including the page routes beside it", () => {
    expect(isPageListReread("/api/builder/themes")).toBe(false);
    expect(isPageListReread("/api/builder/landing-pages/bulk-publish")).toBe(false);
    expect(isPageListReread("/api/builder/landing-pages/123")).toBe(false);
    expect(isPageListReread("/api/builder/page-snapshots")).toBe(false);
  });
});
