// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultBackgroundSettings, normalizeLayoutSections } from "@/lib/builder-template";
import { BuilderTemplatePreview } from "./builder-template-preview";

/**
 * SC-1033. "You Might Also Like" and Blog Post List built every card link on
 * `/blog-post-view` when no Post Page was named, so on a site whose post page
 * is `/blog-post` (Delray) a visitor clicked a card and got a missing page.
 * Latest Posts already asked the site; these two now do the same.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let projectCounter = 0;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  delete (window as unknown as { __SITE_CONFIG__?: unknown }).__SITE_CONFIG__;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const POSTS = [
  { id: "p1", slug: "current-post", title: "Current Post", status: "published", tags: ["a"], categoryIds: [] },
  { id: "p2", slug: "other-post", title: "Other Post", status: "published", tags: ["a"], categoryIds: [] },
];

function stubApi(sitePages: string[]) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const href = String(url);
    if (href.includes("/api/public/page")) {
      const slug = new URL(href, "http://x").searchParams.get("slug") ?? "";
      return { ok: sitePages.includes(slug), status: sitePages.includes(slug) ? 200 : 404, json: async () => ({}) };
    }
    if (href.includes("/api/blog/relations")) return { ok: true, json: async () => ({ relatedIds: [] }) };
    if (href.includes("/api/blog/categories")) return { ok: true, json: async () => ({ categories: [] }) };
    if (/\/api\/blog\/posts\/[^?]+/.test(href)) return { ok: true, json: async () => ({ post: POSTS[0] }) };
    if (href.includes("/api/blog/posts")) return { ok: true, json: async () => ({ posts: POSTS }) };
    return { ok: false, status: 404, json: async () => ({}) };
  }));
}

async function render(type: string, settings: Record<string, string>, sitePages: string[]) {
  // The probe is cached per project, so every render needs its own.
  projectCounter += 1;
  (window as unknown as { __SITE_CONFIG__: unknown }).__SITE_CONFIG__ = { projectId: `proj-${projectCounter}` };
  window.history.replaceState({}, "", "/somewhere?post=current-post");
  stubApi(sitePages);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <BuilderTemplatePreview
        layoutSections={normalizeLayoutSections([
          { id: "row-1", title: "Post", layout: "single",
            modules: [{ id: "m-1", type, column: "main", text: "", settings }] }
        ])}
        pageBackground={createDefaultBackgroundSettings()}
        showShell={false}
        liveSite
      />
    );
  });
  for (let i = 0; i < 40; i += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

const cardLinks = () =>
  Array.from(document.querySelectorAll("a"))
    .map((a) => a.getAttribute("href") ?? "")
    .filter((h) => h.includes("post=other-post"));

describe.each([
  ["Related Posts (You Might Also Like)", "blog-related-posts", { matchBy: "tags", count: "3" }],
  ["Blog Post List", "blog-post-list", {}],
] as const)("%s card links", (_name, type, base) => {
  it("point at /blog-post on a site that has /blog-post and not /blog-post-view", async () => {
    await render(type, { ...base }, ["blog-post"]);
    const links = cardLinks();
    expect(links.length).toBeGreaterThan(0);
    for (const href of links) expect(href.startsWith("/blog-post?")).toBe(true);
  });

  it("stay on /blog-post-view on a site that has it", async () => {
    await render(type, { ...base }, ["blog-post-view"]);
    const links = cardLinks();
    expect(links.length).toBeGreaterThan(0);
    for (const href of links) expect(href.startsWith("/blog-post-view?")).toBe(true);
  });

  it("go to a Post Page that was already saved, whatever the site has", async () => {
    await render(type, { ...base, postSlug: "my-post-page" }, ["blog-post"]);
    const links = cardLinks();
    expect(links.length).toBeGreaterThan(0);
    for (const href of links) expect(href.startsWith("/my-post-page?")).toBe(true);
  });
});
