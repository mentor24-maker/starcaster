/*
 * The Blog Manager's list: every post the project has, drafts first.
 *
 * The manager used to ask `/api/blog/posts?limit=50` once. The store answers
 * newest publish date first with undated posts LAST, so on a blog with 50 or
 * more dated posts every undated draft fell off the end of the only screen
 * that lists posts — saved, and impossible to find. Delray Beach Tennis Center
 * had 54 dated posts and 6 undated drafts on 2026-12-15, so all six drafts and
 * the four oldest posts were missing (SC-1084).
 *
 * Two rules live here, away from React, so each can be tested on its own:
 * read EVERY page, and put the posts still being worked on at the top.
 */

import { readAllPages, type PagedReadResult } from "./blog-feed-paging";

export interface ManagerPost {
  id: string;
  status?: string;
  createdAt?: string;
  created_at?: string;
  updatedAt?: string;
  updated_at?: string;
}

/** A post with no status is a draft: that is what the list has always shown it as. */
export function managerPostStatus(post: { status?: string } | null | undefined): string {
  const status = String(post?.status || "").trim().toLowerCase();
  return status || "draft";
}

function lastTouched(post: ManagerPost): number {
  const stamp = post.updatedAt ?? post.updated_at ?? post.createdAt ?? post.created_at ?? "";
  const time = stamp ? new Date(stamp).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}

/**
 * Drafts first (most recently touched at the top), then everything else in the
 * order the server sent it (newest publish date first), archived posts last.
 *
 * Why drafts lead: a draft is unfinished work somebody will come back for, and
 * an undated one has no publish date to sort by — which is exactly how they
 * ended up at the very bottom before.
 */
export function orderManagerPosts<T extends ManagerPost>(posts: T[]): T[] {
  const rank = (post: T) => {
    const status = managerPostStatus(post);
    if (status === "draft") return 0;
    if (status === "archived") return 2;
    return 1;
  };
  return posts
    .map((post, index) => ({ post, index }))
    .sort((a, b) => {
      const byRank = rank(a.post) - rank(b.post);
      if (byRank) return byRank;
      if (rank(a.post) === 0) {
        const byTouched = lastTouched(b.post) - lastTouched(a.post);
        if (byTouched) return byTouched;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.post);
}

/**
 * "60 posts: 6 drafts, 54 published" — so a list that looks short can be
 * checked against a number, and a cut-short read says so instead of passing
 * for the whole blog.
 */
export function managerCountLabel(posts: ManagerPost[], complete: boolean): string {
  const total = posts.length;
  const counts = new Map<string, number>();
  for (const post of posts) {
    const status = managerPostStatus(post);
    counts.set(status, (counts.get(status) || 0) + 1);
  }
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const parts: string[] = [];
  const drafts = counts.get("draft") || 0;
  const published = counts.get("published") || 0;
  const archived = counts.get("archived") || 0;
  if (drafts) parts.push(plural(drafts, "draft", "drafts"));
  if (published) parts.push(`${published} published`);
  if (archived) parts.push(`${archived} archived`);
  const other = total - drafts - published - archived;
  if (other > 0) parts.push(`${other} other`);
  const head = plural(total, "post", "posts");
  const body = parts.length ? `${head}: ${parts.join(", ")}` : head;
  return complete
    ? body
    : `${body}. Some posts could not be loaded, so this list is not complete. Reload the page to try again.`;
}

/**
 * Every post, through the paged endpoint. A failure on the first page throws
 * (the manager shows "could not load", never "no posts yet"); a failure on a
 * later page returns what was read with `complete: false`.
 */
export async function readAllManagerPosts<T extends ManagerPost>(
  fetchPage: (page: number, limit: number) => Promise<T[]>
): Promise<PagedReadResult<T>> {
  const read = await readAllPages<T>(fetchPage);
  return { items: orderManagerPosts(read.items), complete: read.complete };
}
