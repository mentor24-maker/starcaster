import { describe, expect, it } from "vitest";
import {
  managerCountLabel,
  managerPostStatus,
  orderManagerPosts,
  readAllManagerPosts,
  type ManagerPost,
} from "./blog-manager-list";

/**
 * The Blog Manager asked for 50 posts once, and the store sorts undated posts
 * last — so a blog with fifty dated posts hid every undated draft from the only
 * screen that lists posts (SC-1084; Delray had 54 dated and 6 undated). These
 * hold the two rules that fix it, away from React: read every page, and put
 * drafts first.
 */

type Row = ManagerPost & { publishedAt?: string | null };

/** `/api/blog/posts` as the store answers it: dated newest first, undated LAST. */
function blogOf(dated: number, undatedDrafts: number): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < dated; i += 1) {
    const day = String(28 - (i % 28)).padStart(2, "0");
    rows.push({ id: `dated${i + 1}`, status: "published", publishedAt: `2026-0${1 + (i % 9)}-${day}T00:00:00Z` });
  }
  for (let i = 0; i < undatedDrafts; i += 1) {
    rows.push({ id: `draft${i + 1}`, status: "draft", publishedAt: null, createdAt: `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z` });
  }
  return rows;
}

function pagerOver(rows: Row[]) {
  const asked: Array<{ page: number; limit: number }> = [];
  const read = async (page: number, limit: number) => {
    asked.push({ page, limit });
    const offset = (page - 1) * limit;
    return rows.slice(offset, offset + limit);
  };
  return { read, asked };
}

describe("readAllManagerPosts", () => {
  it("returns Delray's undated drafts: 54 dated posts and 6 drafts all arrive", async () => {
    const { read } = pagerOver(blogOf(54, 6));
    const result = await readAllManagerPosts(read);
    expect(result.complete).toBe(true);
    expect(result.items).toHaveLength(60);
    expect(result.items.filter((p) => p.id.startsWith("draft"))).toHaveLength(6);
  });

  it("keeps reading past the first page: a draft that is the 251st row is still listed", async () => {
    const { read, asked } = pagerOver(blogOf(250, 1));
    const result = await readAllManagerPosts(read);
    expect(asked.length).toBeGreaterThan(1);
    expect(result.items).toHaveLength(251);
    expect(result.items[0].id).toBe("draft1");
  });

  it("lists drafts before published posts", async () => {
    const { read } = pagerOver(blogOf(54, 6));
    const result = await readAllManagerPosts(read);
    const firstSix = result.items.slice(0, 6).map((p) => managerPostStatus(p));
    expect(firstSix).toEqual(["draft", "draft", "draft", "draft", "draft", "draft"]);
    expect(managerPostStatus(result.items[6])).toBe("published");
  });

  it("throws when the first page cannot be read, so the screen never says 'no posts yet'", async () => {
    await expect(
      readAllManagerPosts(async () => { throw new Error("503"); })
    ).rejects.toThrow("503");
  });

  it("marks the list incomplete when a later page fails, and keeps what it read", async () => {
    const rows = blogOf(150, 0);
    const result = await readAllManagerPosts(async (page: number, limit: number) => {
      if (page === 2) throw new Error("timeout");
      return rows.slice((page - 1) * limit, page * limit);
    });
    expect(result.complete).toBe(false);
    expect(result.items).toHaveLength(100);
  });
});

describe("orderManagerPosts", () => {
  it("puts the most recently touched draft at the top", () => {
    const ordered = orderManagerPosts<Row>([
      { id: "pub", status: "published" },
      { id: "old", status: "draft", updatedAt: "2026-01-01T00:00:00Z" },
      { id: "new", status: "draft", updatedAt: "2026-12-01T00:00:00Z" },
    ]);
    expect(ordered.map((p) => p.id)).toEqual(["new", "old", "pub"]);
  });

  it("keeps published posts in the order the server sent and puts archived last", () => {
    const ordered = orderManagerPosts<Row>([
      { id: "arch", status: "archived" },
      { id: "b", status: "published" },
      { id: "a", status: "published" },
      { id: "nostatus" },
    ]);
    expect(ordered.map((p) => p.id)).toEqual(["nostatus", "b", "a", "arch"]);
  });

  it("does not change the list it was given", () => {
    const input: Row[] = [{ id: "pub", status: "published" }, { id: "d", status: "draft" }];
    orderManagerPosts(input);
    expect(input.map((p) => p.id)).toEqual(["pub", "d"]);
  });
});

describe("managerCountLabel", () => {
  it("says how many posts there are and how many are drafts", () => {
    expect(managerCountLabel(blogOf(54, 6), true)).toBe("60 posts: 6 drafts, 54 published");
  });

  it("uses the singular for one", () => {
    expect(managerCountLabel([{ id: "a", status: "draft" }], true)).toBe("1 post: 1 draft");
  });

  it("says so when the list is not the whole blog", () => {
    const label = managerCountLabel(blogOf(100, 0), false);
    expect(label).toContain("100 posts");
    expect(label).toContain("not complete");
  });
});
