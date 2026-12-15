// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultBackgroundSettings, normalizeLayoutSections } from "@/lib/builder-template";
import { BuilderTemplatePreview } from "./builder-template-preview";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
});

async function render(fetchImpl: (url: string) => Promise<unknown>, liveSite: boolean) {
  vi.stubGlobal("fetch", vi.fn(fetchImpl));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const settings = { matchBy: "manual", title: "You Might Also Like", postPageUrl: "/blog-post", manualPosts: JSON.stringify([{ id: "r1", postId: "p1" }]) };
  await act(async () => {
    root!.render(
      <BuilderTemplatePreview
        layoutSections={normalizeLayoutSections([
          { id: "row-1", title: "Row", layout: "single", modules: [{ id: "m1", type: "blog-related-posts", column: "main", text: "", settings }] }
        ])}
        pageBackground={createDefaultBackgroundSettings()}
        showShell={false}
        liveSite={liveSite}
      />
    );
  });
  await act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); });
}

describe("Related Posts manual cards (SC-1035)", () => {
  it("shows a picked post's date when the API returns only camelCase publishedAt", async () => {
    await render(async (url) => {
      if (String(url).includes("/api/blog/posts")) {
        return { ok: true, json: async () => ({ posts: [{ id: "p1", title: "Renamed", slug: "renamed", publishedAt: "2026-03-05T12:00:00Z" }] }) };
      }
      if (String(url).includes("/api/blog/categories")) return { ok: true, json: async () => ({ categories: [] }) };
      return { ok: false, status: 404, json: async () => ({}) };
    }, true);
    expect(document.body.textContent).toContain("Renamed");
    expect(document.body.textContent).toContain("2026");
  });

  it("renders nothing for a visitor while the chosen posts are still loading", async () => {
    await render(() => new Promise(() => {}), true);
    expect(document.body.textContent).not.toContain("You Might Also Like");
    expect(document.body.textContent).not.toContain("Loading related posts");
  });
});
