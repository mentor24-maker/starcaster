import { describe, expect, it } from "vitest";
import {
  isEmptyRow,
  parseRelatedPosts,
  pickedRow,
  resolveManualEntries,
  unavailableNote,
  type RelatedPostRecord
} from "./related-posts-manual";

const post = (over: Partial<RelatedPostRecord> = {}): RelatedPostRecord => ({
  id: "p1",
  title: "Junior academy",
  slug: "junior-academy",
  ...over
});

describe("Related Posts manual rows (SC-1035)", () => {
  it("saves only the row key and the post id", () => {
    expect(pickedRow("related-1", "p1")).toEqual({ id: "related-1", postId: "p1" });
  });

  it("resolves a chosen post by id, so a rename and a new slug reach the card", () => {
    const rows = [pickedRow("r1", "p1")];
    const before = resolveManualEntries(rows, [post()]);
    const after = resolveManualEntries(rows, [post({ title: "Junior academy 2027", slug: "junior-2027" })]);
    expect(before[0]).toMatchObject({ kind: "post", post: { title: "Junior academy" } });
    expect(after[0]).toMatchObject({ kind: "post", post: { title: "Junior academy 2027", slug: "junior-2027" } });
  });

  it("keeps the saved order and does not cut to a count", () => {
    const rows = ["c", "a", "b", "d"].map((id) => pickedRow(`r-${id}`, id));
    const out = resolveManualEntries(rows, ["a", "b", "c", "d"].map((id) => post({ id, title: id, slug: id })));
    expect(out.map((e) => e.kind === "post" && e.post.id)).toEqual(["c", "a", "b", "d"]);
  });

  it("marks a chosen draft or deleted post unavailable instead of dropping it silently", () => {
    const out = resolveManualEntries([pickedRow("r1", "gone")], [post()]);
    expect(out[0]).toEqual({ kind: "unavailable", rowId: "r1", postId: "gone" });
  });

  it("keeps a row saved before the change as typed, so live sites do not change", () => {
    const manualPosts = JSON.stringify([{ id: "old", title: "Sunday mixer", url: "/sunday" }]);
    const rows = parseRelatedPosts({ manualPosts });
    const out = resolveManualEntries(rows, []);
    expect(out[0]).toMatchObject({ kind: "typed", row: { title: "Sunday mixer", url: "/sunday" } });
  });

  it("names a draft and a deleted post in the editor note", () => {
    expect(unavailableNote({ title: "Mixer", status: "draft" })).toBe("'Mixer' is a draft, so it is hidden from visitors.");
    expect(unavailableNote(null)).toContain("no longer exists");
  });

  it("keeps a row from Add Post that has no post chosen yet, so the picker appears", () => {
    const rows = parseRelatedPosts({ manualPosts: JSON.stringify([{ id: "related-1" }]) });
    expect(rows).toEqual([{ id: "related-1" }]);
    expect(isEmptyRow(rows[0])).toBe(true);
  });

  it("keeps an empty row off the live site (it is neither a post nor a typed card)", () => {
    const out = resolveManualEntries([{ id: "related-1" }, pickedRow("r2", "p1")], [post()]);
    expect(out[0]).toEqual({ kind: "empty", rowId: "related-1" });
    expect(out.filter((e) => e.kind === "post" || e.kind === "typed")).toHaveLength(1);
  });
});
