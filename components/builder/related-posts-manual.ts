/*
 * "You Might Also Like" → Manual selection (SC-1035).
 *
 * A chosen post is saved as its ID only — `{ id, postId }` — and the card's
 * title, address, picture and date are read from the post every time the page
 * is shown (CLAUDE.md landmine 19, docs/DOCTRINE.md §5.34). Until now the panel
 * saved typed copies, so renaming a post left a stale title and a dead link.
 *
 * Rows saved before this change carry typed text and no `postId`. They are
 * kept and rendered exactly as before, so no live site changes on deploy; the
 * editor marks them and offers the picker.
 *
 * Kept free of React so the rules can be tested without rendering anything.
 */

export type RelatedPostRow = {
  /** The row's own key (React key, move/remove target). Never the post's id. */
  id: string;
  /** The blog post's id. Present on every row saved by the picker. */
  postId?: string;
  /** Typed copies — only on rows saved before SC-1035. */
  title?: string;
  imageUrl?: string;
  url?: string;
  date?: string;
  categories?: string;
};

export type RelatedPostRecord = {
  id: string;
  title: string;
  slug: string;
  featuredImageUrl?: string;
  featured_image_url?: string;
  published_at?: string;
  categoryIds?: string[];
  excerpt?: string;
  author?: string;
};

/** A row that stores which post it is (the new shape). */
export function isPickedRow(row: RelatedPostRow): boolean {
  return typeof row.postId === "string" && row.postId.trim() !== "";
}

/** A row from before SC-1035: typed words, no post behind it. */
export function isTypedRow(row: RelatedPostRow): boolean {
  return !isPickedRow(row) && typeof row.title === "string";
}

/** "Add Post" was pressed and nothing is chosen yet. Kept in the editor, never shown to visitors. */
export function isEmptyRow(row: RelatedPostRow): boolean {
  return !isPickedRow(row) && !isTypedRow(row);
}

export function parseRelatedPosts(settings: Record<string, string>): RelatedPostRow[] {
  try {
    const parsed = JSON.parse(settings.manualPosts || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is RelatedPostRow =>
        // A row with only a key is kept: it is "Add Post" waiting for a pick.
        !!x && typeof x === "object" && ((typeof x.id === "string" && x.id !== "") || typeof x.postId === "string" || typeof x.title === "string")
    );
  } catch {
    return [];
  }
}

/** What gets saved for a chosen post: the key and the id, nothing copied. */
export function pickedRow(rowId: string, postId: string): RelatedPostRow {
  return { id: rowId, postId };
}

export type ManualEntry =
  | { kind: "post"; rowId: string; post: RelatedPostRecord }
  | { kind: "typed"; rowId: string; row: RelatedPostRow }
  /** A row nobody has picked a post for yet: editor only, never on the live site. */
  | { kind: "empty"; rowId: string }
  /** A chosen post that is not among the published ones: a draft, or deleted. */
  | { kind: "unavailable"; rowId: string; postId: string };

/**
 * Turn the saved rows into what the page shows, in the saved order.
 *
 * A picked row is looked up in the published posts BY ID, so a rename or a new
 * address changes the card with no edit to the page. One that is not found is
 * `unavailable` — left off the live site, named in the editor.
 */
export function resolveManualEntries(rows: RelatedPostRow[], published: RelatedPostRecord[]): ManualEntry[] {
  const byId = new Map(published.map((p) => [p.id, p]));
  return rows.map((row): ManualEntry => {
    if (isEmptyRow(row)) return { kind: "empty", rowId: row.id };
    if (isTypedRow(row)) return { kind: "typed", rowId: row.id, row };
    const post = byId.get(row.postId as string);
    return post
      ? { kind: "post", rowId: row.id, post }
      : { kind: "unavailable", rowId: row.id, postId: row.postId as string };
  });
}

/** The editor note for a chosen post that is not live. `found` is what the id reads as now. */
export function unavailableNote(found: { title: string; status: string } | null): string {
  if (!found) return "A chosen post no longer exists, so it is hidden from visitors.";
  const state =
    found.status === "scheduled" ? "scheduled, not published yet" : found.status === "archived" ? "archived" : found.status === "published" ? "not published" : "a draft";
  return `'${found.title || "Untitled post"}' is ${state}, so it is hidden from visitors.`;
}

/** Shown in the editor when the published-post list could not be read at all, so no row is wrongly called a draft. */
export const MANUAL_POSTS_LOAD_FAILED_NOTE = "The chosen posts could not be fully checked right now, so some may be hidden. Reload to try again.";
