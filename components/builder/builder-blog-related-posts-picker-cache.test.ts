// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { BLOG_FEED_PAGE_SIZE } from "./blog-feed-paging";
import { loadPostChoices } from "./builder-blog-related-posts-module-settings";

afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as unknown as { App?: unknown }).App;
});

function useProject(id: string) {
  (window as unknown as { App: unknown }).App = {
    api: async () => ({}),
    getSessionToken: () => "t",
    projectContext: { getSessionProjectId: () => id }
  };
}

describe("Related Posts picker list is per project (SC-1035)", () => {
  it("reads a fresh list after the admin switches project, instead of offering the old project's posts", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const project = (init?.headers as Record<string, string>)["X-Project-ID"];
      return { ok: true, json: async () => ({ posts: [{ id: `${project}-post`, title: `Post of ${project}` }] }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    useProject("proj-A");
    expect(await loadPostChoices()).toEqual([{ id: "proj-A-post", title: "Post of proj-A" }]);
    // Same project again: one read, shared by every picker row.
    await loadPostChoices();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    useProject("proj-B");
    expect(await loadPostChoices()).toEqual([{ id: "proj-B-post", title: "Post of proj-B" }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not remember a partial read, so the next picker row asks again", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls += 1;
      if (String(url).includes("page=2")) return { ok: false, status: 500, json: async () => ({}) };
      const posts = Array.from({ length: BLOG_FEED_PAGE_SIZE }, (_, i) => ({ id: `c${i}`, title: `P${i}` }));
      return { ok: true, json: async () => ({ posts }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    useProject("proj-partial");
    await loadPostChoices();
    const first = calls;
    await loadPostChoices();
    expect(calls).toBeGreaterThan(first);
  });
});
