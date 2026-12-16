// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultBackgroundSettings, normalizeLayoutSections } from "@/lib/builder-template";
import { BuilderTemplatePreview } from "./builder-template-preview";

/**
 * SC-1084: the Blog Manager AS RENDERED, over an endpoint that behaves the way
 * `/api/blog/posts` does — it honours `limit` and `page`, caps a page at 100,
 * and sorts undated posts last.
 *
 * The rules themselves are tested in components/builder/blog-manager-list.test.ts.
 * This file exists because those tests cannot notice the component going back
 * to one `limit=50` request: the helper would still be correct and simply not
 * be called. Here the blog is Delray's on 2026-12-15 — 54 dated posts, 6
 * undated drafts — and the old request shows 50 rows and no draft.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Row = { id: string; title: string; slug: string; status: string; publishedAt: string | null; createdAt: string };

function delrayBlog(): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < 54; i += 1) {
    rows.push({
      id: `dated${i + 1}`,
      title: `Dated post ${i + 1}`,
      slug: `dated-${i + 1}`,
      status: "published",
      publishedAt: new Date(Date.UTC(2026, 10, 30) - i * 86400000).toISOString(),
      createdAt: "2026-01-01T00:00:00Z",
    });
  }
  for (let i = 0; i < 6; i += 1) {
    rows.push({
      id: `draft${i + 1}`,
      title: `Undated draft ${i + 1}`,
      slug: `draft-${i + 1}`,
      status: "draft",
      publishedAt: null,
      createdAt: `2026-12-0${i + 1}T00:00:00Z`,
    });
  }
  return rows;
}

/** The endpoint: dated newest first, undated last, `limit` capped at 100. */
function blogEndpoint(rows: Row[], { failPosts = false } = {}) {
  const asked: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.startsWith("/api/blog/posts")) {
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }
    asked.push(url);
    if (failPosts) return { ok: false, status: 503, json: async () => ({}) } as Response;
    const params = new URL(url, "http://localhost").searchParams;
    const limit = Math.min(100, Math.max(1, parseInt(params.get("limit") || "20", 10) || 20));
    const page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
    const posts = rows.slice((page - 1) * limit, page * limit);
    return { ok: true, status: 200, json: async () => ({ ok: true, posts }) } as Response;
  });
  return { fetchMock, asked };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function renderManager() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <BuilderTemplatePreview
        pageBackground={createDefaultBackgroundSettings()}
        layoutSections={normalizeLayoutSections([
          {
            id: "row-1",
            title: "Admin",
            layout: "single",
            modules: [
              { id: "m-1", type: "blog-post-manager", column: "main", name: "", text: "", settings: {} },
            ],
          },
        ] as never)}
      />
    );
  });
  // Let the paged read (one promise per page) and the state updates settle.
  for (let i = 0; i < 10; i += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
  return host;
}

afterEach(() => {
  act(() => { root?.unmount(); });
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
});

describe("Blog Manager: the list a client sees", () => {
  it("shows all 60 of Delray's posts, the 6 undated drafts included", async () => {
    const { fetchMock } = blogEndpoint(delrayBlog());
    vi.stubGlobal("fetch", fetchMock);
    const el = await renderManager();
    const titles = Array.from(el.querySelectorAll(".builder-blog-post-manager-item-title")).map((n) => n.textContent);
    expect(titles).toHaveLength(60);
    expect(titles.filter((t) => String(t).startsWith("Undated draft"))).toHaveLength(6);
  });

  it("asks for the second page: a blog longer than one page of 100 is listed whole", async () => {
    // Delray's 60 fit in one page of 100, so on its own that case cannot tell
    // a request that sends the page number from one that does not.
    const rows: Row[] = [];
    for (let i = 0; i < 129; i += 1) {
      rows.push({
        id: `long${i + 1}`,
        title: `Long blog post ${i + 1}`,
        slug: `long-${i + 1}`,
        status: "published",
        publishedAt: new Date(Date.UTC(2026, 10, 30) - i * 86400000).toISOString(),
        createdAt: "2026-01-01T00:00:00Z",
      });
    }
    rows.push({ id: "tail-draft", title: "The draft at the very end", slug: "tail", status: "draft", publishedAt: null, createdAt: "2026-12-01T00:00:00Z" });
    const { fetchMock, asked } = blogEndpoint(rows);
    vi.stubGlobal("fetch", fetchMock);
    const el = await renderManager();
    const titles = Array.from(el.querySelectorAll(".builder-blog-post-manager-item-title")).map((n) => String(n.textContent));
    expect(titles).toHaveLength(130);
    expect(titles[0]).toBe("The draft at the very end");
    expect(asked.some((url) => /[?&]page=2\b/.test(url))).toBe(true);
    expect(el.querySelector(".builder-blog-post-manager-count")?.getAttribute("data-complete")).toBe("true");
  });

  it("lists the drafts first", async () => {
    const { fetchMock } = blogEndpoint(delrayBlog());
    vi.stubGlobal("fetch", fetchMock);
    const el = await renderManager();
    const titles = Array.from(el.querySelectorAll(".builder-blog-post-manager-item-title")).map((n) => String(n.textContent));
    expect(titles.slice(0, 6).every((t) => t.startsWith("Undated draft"))).toBe(true);
    expect(titles[6]).toBe("Dated post 1");
  });

  it("says how many posts there are, by kind", async () => {
    const { fetchMock } = blogEndpoint(delrayBlog());
    vi.stubGlobal("fetch", fetchMock);
    const el = await renderManager();
    expect(el.querySelector(".builder-blog-post-manager-count")?.textContent).toBe("60 posts: 6 drafts, 54 published");
  });

  it("says the posts could not be loaded, never 'No posts yet', when the read fails", async () => {
    const { fetchMock } = blogEndpoint(delrayBlog(), { failPosts: true });
    vi.stubGlobal("fetch", fetchMock);
    const el = await renderManager();
    expect(el.textContent).toContain("could not be loaded");
    expect(el.textContent).not.toContain("No posts yet");
    expect(el.querySelector(".builder-blog-post-manager-item")).toBeNull();
  });

  it("still says 'No posts yet' for a blog that really is empty", async () => {
    const { fetchMock } = blogEndpoint([]);
    vi.stubGlobal("fetch", fetchMock);
    const el = await renderManager();
    expect(el.textContent).toContain("No posts yet");
    expect(el.textContent).not.toContain("could not be loaded");
  });
});
