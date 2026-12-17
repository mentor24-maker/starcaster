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

import { emptyHeadlinesMessage, filterHeadlines, newsTopics, speechAvailable, speechText } from "./news-headlines";

const item = (title: string, topic: string, excerpt = "") => ({ title, topic, excerpt, link: `https://x.test/${title}`, publishedAt: "", source: "S" });
const items = [item("Tennis final tonight", "Sports", "Big match"), item("Markets rally", "Business", "Stocks up"), item("Football draw", "Sports")];

describe("news headlines search, topic and Listen", () => {
  it("lists only topics present", () => {
    expect(newsTopics(items)).toEqual(["Sports", "Business"]);
    expect(newsTopics([item("a", "")])).toEqual([]);
  });
  it("filters by search, topic, both, and none", () => {
    expect(filterHeadlines(items, "", "")).toHaveLength(3);
    expect(filterHeadlines(items, "tennis", "").map((i) => i.title)).toEqual(["Tennis final tonight"]);
    expect(filterHeadlines(items, "stocks", "").map((i) => i.title)).toEqual(["Markets rally"]);
    expect(filterHeadlines(items, "", "Sports")).toHaveLength(2);
    expect(filterHeadlines(items, "football", "Sports")).toHaveLength(1);
    expect(filterHeadlines(items, "tennis", "Business")).toEqual([]);
    expect(filterHeadlines(items, "zzzz", "")).toEqual([]);
  });
  it("names the cause when nothing is left", () => {
    expect(emptyHeadlinesMessage("tennis", "")).toBe('No headlines match "tennis"');
    expect(emptyHeadlinesMessage("", "Sports")).toBe("No Sports headlines right now");
    expect(emptyHeadlinesMessage("x", "Sports")).toBe('No Sports headlines match "x"');
  });
  it("reads title then excerpt aloud", () => {
    expect(speechText(items[0])).toBe("Tennis final tonight. Big match");
    expect(speechText(items[2])).toBe("Football draw");
  });
  it("shows no Listen buttons without a speech voice", () => {
    expect(speechAvailable({})).toBe(false);
    expect(speechAvailable(undefined)).toBe(false);
    expect(speechAvailable({ speechSynthesis: {}, SpeechSynthesisUtterance: function () {} })).toBe(true);
  });
});
