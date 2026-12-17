/**
 * News Headlines module (`news-headlines`, SC-1113) — settings defaults and
 * limits shared by the settings panel and the renderer. The server half is
 * lib/newsFeeds.js; its limits (MAX_FEEDS, MAX_COUNT, DEFAULT_COUNT) are the
 * same numbers and must be kept in step.
 */

export const NEWS_MAX_FEEDS = 10;
export const NEWS_MAX_COUNT = 24;
export const NEWS_DEFAULT_COUNT = 6;
export const NEWS_MAX_COLUMNS = 4;

export type NewsFeed = { url: string; source: string; topic: string };

export type NewsHeadline = {
  title: string;
  link: string;
  publishedAt: string;
  excerpt: string;
  source: string;
  topic: string;
};

export type NewsProblem = { source: string; url: string; reason: string };

/** The saved feed list (a JSON string in module settings) as rows. Bad input is an empty list. */
export function parseNewsFeeds(raw: unknown): NewsFeed[] {
  let list: unknown = raw;
  if (typeof list === "string") {
    try { list = JSON.parse(list); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
    .slice(0, NEWS_MAX_FEEDS)
    .map((row) => ({
      url: String(row.url ?? ""),
      source: String(row.source ?? ""),
      topic: String(row.topic ?? "")
    }));
}

export function serializeNewsFeeds(feeds: NewsFeed[]): string {
  return JSON.stringify(feeds.slice(0, NEWS_MAX_FEEDS));
}

export function newsCount(raw: unknown): number {
  const n = parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return NEWS_DEFAULT_COUNT;
  return Math.min(NEWS_MAX_COUNT, Math.max(1, n));
}

export function newsColumns(raw: unknown): number {
  const n = parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return 3;
  return Math.min(NEWS_MAX_COLUMNS, Math.max(1, n));
}

/** "2 hours ago". Empty when the feed gave no usable date. */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"} ago`;
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return unit(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return unit(hours, "hour");
  const days = Math.floor(hours / 24);
  if (days < 30) return unit(days, "day");
  return unit(Math.floor(days / 30), "month");
}
