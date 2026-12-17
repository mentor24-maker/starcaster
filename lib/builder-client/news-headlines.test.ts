import { describe, expect, it } from "vitest";
import { newsColumns, newsCount, parseNewsFeeds, serializeNewsFeeds, timeAgo } from "./news-headlines";

describe("news headlines settings", () => {
  it("round-trips the feed list", () => {
    const feeds = [{ url: "https://a.test/rss", source: "A", topic: "Sports" }];
    expect(parseNewsFeeds(serializeNewsFeeds(feeds))).toEqual(feeds);
  });
  it("treats bad input as no feeds", () => {
    expect(parseNewsFeeds("not json")).toEqual([]);
    expect(parseNewsFeeds(undefined)).toEqual([]);
  });
  it("caps the count and columns", () => {
    expect(newsCount("99")).toBe(24);
    expect(newsCount("0")).toBe(1);
    expect(newsCount("")).toBe(6);
    expect(newsColumns("9")).toBe(4);
  });
  it("says how long ago", () => {
    const now = Date.parse("2026-12-17T12:00:00Z");
    expect(timeAgo("2026-12-17T10:00:00Z", now)).toBe("2 hours ago");
    expect(timeAgo("2026-12-17T11:59:00Z", now)).toBe("1 minute ago");
    expect(timeAgo("", now)).toBe("");
  });
});
