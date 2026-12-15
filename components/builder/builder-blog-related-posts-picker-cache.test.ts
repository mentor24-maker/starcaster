// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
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
});
