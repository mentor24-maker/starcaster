// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import YoutubeFeedPanel, {
  DEFAULT_FEED_FILTERS,
  chunk,
  MIN_GAP_MS,
  emptyFeedMessage,
  feedQuery,
  isRateLimit,
  outcomesFor,
  progressLine,
  type FeedItem,
} from "./youtube-feed-panel";
import { PROJECT_SWITCH_EVENT } from "../activity-list/activity-list-panel";

/**
 * SC-1185. The screen runs against a fake /api/activity-items and a fake
 * backfill-details that keep their own state, so "sent" is read back from the
 * fake's rows, never from what the screen says.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const video = (n: number, extra: Partial<FeedItem> = {}): FeedItem => ({
  id: `v${String(n).padStart(2, "0")}`, kind: "video", url: `https://www.youtube.com/watch?v=abcdefghi${String(n).padStart(2, "0")}`,
  title: `Video ${n}`, source: "chrome", lastSeenAt: "2026-12-20T00:00:00Z",
  savedAt: `2026-12-${String(30 - (n % 28)).padStart(2, "0")}T00:00:00Z`, feedStatus: "new", tags: [], ...extra,
});

describe("helpers", () => {
  it("opens on bookmarked, new videos, and asks the server for exactly that", () => {
    const q = new URLSearchParams(feedQuery(DEFAULT_FEED_FILTERS, 0, "America/Denver"));
    expect(q.get("kind")).toBe("video");
    expect(q.get("feed")).toBe("bookmarked");
    expect(q.get("status")).toBe("new");
    expect(new URLSearchParams(feedQuery({ ...DEFAULT_FEED_FILTERS, status: "all", view: "all" }, 50)).has("status")).toBe(false);
  });

  it("an empty Feed says why", () => {
    expect(emptyFeedMessage({ ...DEFAULT_FEED_FILTERS, view: "all", status: "all" }, [])).toMatch(/Phoebe/);
    expect(emptyFeedMessage(DEFAULT_FEED_FILTERS, [])).toMatch(/sent, skipped or marked unavailable/);
    expect(emptyFeedMessage({ ...DEFAULT_FEED_FILTERS, q: "tennis" }, [])).toBe('No videos bookmarked, marked new, matching "tennis".');
    expect(emptyFeedMessage({ ...DEFAULT_FEED_FILTERS, tag: "t9" }, [])).toBe("This project has no tag 't9'.");
    expect(emptyFeedMessage(DEFAULT_FEED_FILTERS, [], "", { all: 0, bookmarked: 0 })).toMatch(/Phoebe/);
    expect(emptyFeedMessage(DEFAULT_FEED_FILTERS, [], "", { all: 5, bookmarked: 0 })).toMatch(/only watched videos/);
    expect(emptyFeedMessage(DEFAULT_FEED_FILTERS, [], "", { all: 5, bookmarked: 2 })).toMatch(/sent, skipped or marked unavailable/);
    expect(emptyFeedMessage(DEFAULT_FEED_FILTERS, [], "", null, "pending")).toMatch(/Checking/);
    expect(emptyFeedMessage(DEFAULT_FEED_FILTERS, [], "", null, "failed")).toMatch(/could not be read/);
  });

  it("reads the server's per-video answers: sent only when saved, unavailable only when YouTube says gone", () => {
    const [a, b, c, d] = [video(1), video(2), video(3), video(4)];
    const out = outcomesFor([a, b, c, d], {
      items: [
        { video_url: a.url, status: "updated" },
        { video_url: b.url, status: "skipped", reason: "already_has_details" },
        { video_url: c.url, status: "failed", error: "YouTube says this video is unavailable: Video unavailable", unavailable: true },
        // d is missing from the answer
      ],
    });
    expect(out.map((o) => o.status)).toEqual(["sent", "sent", "unavailable", "new"]);
    expect(out[3].reason).toMatch(/did not say/);
    expect(outcomesFor([a], { items: [{ video_url: a.url, status: "failed", error: "HTTP 503" }] })[0]).toEqual({ id: a.id, status: "new", reason: "HTTP 503" });
    expect(outcomesFor([a], null)[0].status).toBe("new");
  });

  it("batches, spots the rate limit, and words the progress", () => {
    expect(chunk([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(isRateLimit(new Error("Too many requests"))).toBe(true);
    expect(isRateLimit(new Error("HTTP 500"))).toBe(false);
    expect(progressLine(4, 9, 3, 1)).toBe("Sending 4 of 9 — 3 sent, 1 not sent");
  });
});

describe("screen", () => {
  let host: HTMLDivElement;
  let root: Root;
  let rows: FeedItem[];
  let calls: string[];
  let failUrls: Set<string>;
  let goneUrls: Set<string>;
  let gate: Promise<void> | null;
  let rateOnce: boolean;
  let listGate: Promise<void> | null;

  beforeEach(() => {
    rows = [];
    for (let n = 1; n <= 60; n += 1) rows.push(video(n));
    calls = [];
    failUrls = new Set();
    goneUrls = new Set();
    gate = null;
    rateOnce = false;
    listGate = null;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    (window as unknown as { App: unknown }).App = {
      api: async (path: string, options: { method?: string; body?: string } = {}) => {
        calls.push(`${options.method || "GET"} ${path}`);
        const url = new URL(path, "http://local");
        if (url.pathname === "/api/activity-tags") return { data: [] };
        if (url.pathname === "/api/activity-items") {
          const q = url.searchParams;
          const offset = Number(q.get("offset") || 0);
          // A page that was already on its way answers from the state it saw when it left.
          let list = rows.filter((r) => !q.get("status") || r.feedStatus === q.get("status"));
          list = list.filter((r) => q.get("feed") !== "bookmarked" || r.savedAt);
          if (listGate && offset > 0) { const wait = listGate; listGate = null; await wait; }
          const limit = Number(q.get("limit") || 50);
          return { data: { items: list.slice(offset, offset + limit), total: list.length, hasMore: offset + limit < list.length } };
        }
        if (url.pathname === "/api/activity-items/feed-status") {
          const body = JSON.parse(options.body || "{}");
          const changed = rows.filter((r) => body.itemIds.includes(r.id));
          changed.forEach((r) => { r.feedStatus = body.status; });
          return { data: { changed: changed.length, notFound: [], items: changed.map((r) => ({ id: r.id, feedStatus: r.feedStatus })) } };
        }
        if (url.pathname === "/api/acquire/youtube-videos/backfill-details") {
          const body = JSON.parse(options.body || "{}");
          if (rateOnce) { rateOnce = false; throw new Error("Too many requests"); }
          if (gate) await gate;
          return {
            data: {
              items: (body.video_urls as string[]).map((u) => (failUrls.has(u)
                ? { video_url: u, status: "failed", error: "Could not parse YouTube player data" }
                : goneUrls.has(u)
                  ? { video_url: u, status: "failed", error: "YouTube says this video is unavailable", unavailable: true }
                  : { video_url: u, status: "updated" })),
            },
          };
        }
        throw new Error(`unexpected call ${path}`);
      },
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    delete (window as unknown as { App?: unknown }).App;
  });

  async function mount() {
    await act(async () => { root.render(<YoutubeFeedPanel />); });
    await act(async () => { await Promise.resolve(); });
  }
  const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
  const box = (title: string) => host.querySelector(`input[aria-label="Tick ${title}"]`) as HTMLInputElement;
  const button = (text: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === text) || null;
  const status = (id: string) => host.querySelector(`[data-testid="feed-status-${id}"]`)?.textContent;
  const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

  it("pages past the first 50 videos", async () => {
    await mount();
    expect(host.querySelectorAll("tbody tr").length).toBe(50);
    expect(host.querySelector('[data-testid="feed-count"]')?.textContent).toBe("50 of 60 videos · 0 ticked");
    await click(button("Load More"));
    await settle();
    expect(host.querySelectorAll("tbody tr").length).toBe(60);
  });

  it("sends three ticked videos, marks those three sent, and a failed one stays new with its reason", async () => {
    failUrls.add(rows[1].url);
    await mount();
    await click(box("Video 1"));
    await click(box("Video 2"));
    await click(box("Video 3"));
    await click(button("Send Selected to Target"));
    await settle();
    // The fake's own rows are the evidence.
    expect(rows.filter((r) => r.feedStatus === "sent").map((r) => r.id)).toEqual(["v01", "v03"]);
    expect(rows[1].feedStatus).toBe("new");
    expect(calls.filter((c) => c.includes("backfill-details")).length).toBe(1);
    expect(host.textContent).toContain("Could not parse YouTube player data");
    expect(host.textContent).toContain("2 sent to Target, 1 not sent");
    // Sent videos leave the default (New) view; the failed one is still there.
    expect(host.querySelector('[data-testid="feed-status-v02"]')?.textContent).toBe("New");
    expect(host.querySelector('[data-testid="feed-status-v01"]')).toBeNull();
  });

  it("marks a video YouTube says is gone as unavailable, and Skip can be undone", async () => {
    goneUrls.add(rows[0].url);
    await mount();
    await click(box("Video 1"));
    await click(button("Send Selected to Target"));
    await settle();
    expect(rows[0].feedStatus).toBe("unavailable");
    expect(host.textContent).toContain("0 sent to Target, 1 marked unavailable because YouTube says it is gone");

    await click(host.querySelector('button[aria-label="Skip Video 4"]'));
    await settle();
    expect(rows[3].feedStatus).toBe("skipped");
    expect(host.querySelector('[data-testid="feed-status-v04"]')).toBeNull();
    // Choose Skipped under Status, then undo.
    const select = host.querySelector('select[aria-label="Status"]') as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "skipped");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    await click(button("Undo Skip"));
    await settle();
    expect(rows[3].feedStatus).toBe("new");
  });

  it("skipping three then scrolling to the end shows every remaining video", async () => {
    await mount();
    await click(box("Video 1")); await click(box("Video 2")); await click(box("Video 3"));
    await click(button("Skip Selected"));
    await settle();
    expect(host.querySelectorAll("tbody tr").length).toBe(47);
    await click(button("Load More"));
    await settle();
    // 60 videos, 3 skipped: all 57 are on screen and the count agrees.
    expect(host.querySelectorAll("tbody tr").length).toBe(57);
    expect(host.querySelector('[data-testid="feed-count"]')?.textContent).toBe("57 of 57 videos · 0 ticked");
  });

  it("clearing a whole first page loads the next one instead of saying everything is done", async () => {
    rows = [];
    for (let n = 1; n <= 65; n += 1) rows.push(video(n));
    await mount();
    await click(host.querySelector('input[aria-label="Tick all videos shown"]'));
    await click(button("Skip Selected"));
    await settle();
    expect(host.querySelector('[data-testid="feed-empty"]')).toBeNull();
    expect(host.querySelectorAll("tbody tr").length).toBe(15);
    expect(host.textContent).not.toContain("Everything bookmarked has been sent");
  });

  it("a project holding no videos says nothing has been sent yet, in the default view", async () => {
    rows = [];
    await mount();
    await settle();
    expect(host.querySelector('[data-testid="feed-empty"]')?.textContent).toMatch(/Phoebe/);
  });

  it("a project holding only watched videos does not claim its bookmarks were sent", async () => {
    rows = [video(1, { savedAt: null }), video(2, { savedAt: null })];
    await mount();
    await settle();
    expect(host.querySelector('[data-testid="feed-empty"]')?.textContent).toMatch(/only watched videos/);
  });

  it("switching project during a send does not leave the Feed locked", async () => {
    let release = () => {};
    gate = new Promise<void>((resolve) => { release = resolve; });
    await mount();
    await click(box("Video 1"));
    await click(button("Send Selected to Target"));
    expect((box("Video 2") as HTMLInputElement).disabled).toBe(true);
    await act(async () => { window.dispatchEvent(new Event(PROJECT_SWITCH_EVENT)); });
    await settle();
    release();
    await settle();
    const send = button("Send Selected to Target") as HTMLButtonElement;
    expect(send).not.toBeNull();
    const first = host.querySelector('input[aria-label^="Tick "]') as HTMLInputElement;
    expect(first.disabled).toBe(false);
  });

  describe("waits between sends", () => {
    const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    const backfills = () => calls.filter((c) => c.includes("backfill-details")).length;
    const tickFour = async () => { for (const n of [1, 2, 3, 4]) await click(box(`Video ${n}`)); };

    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it("a project switch during the gap between batches stops the send before the next batch", async () => {
      await mount();
      await tickFour();
      await click(button("Send Selected to Target"));
      await tick(0);
      expect(backfills()).toBe(1);
      await act(async () => { window.dispatchEvent(new Event(PROJECT_SWITCH_EVENT)); });
      await tick(MIN_GAP_MS + 1000);
      expect(backfills()).toBe(1);
    });

    it("a project switch during the rate-limit wait stops the retry", async () => {
      rateOnce = true;
      await mount();
      await tickFour();
      await click(button("Send Selected to Target"));
      await tick(0);
      expect(backfills()).toBe(1);
      await act(async () => { window.dispatchEvent(new Event(PROJECT_SWITCH_EVENT)); });
      await tick(30000);
      expect(backfills()).toBe(1);
    });

    it("Stop After This Batch pressed during the gap sends no further batch", async () => {
      await mount();
      await tickFour();
      await click(button("Send Selected to Target"));
      await tick(0);
      expect(backfills()).toBe(1);
      await click(button("Stop After This Batch"));
      await tick(MIN_GAP_MS + 1000);
      expect(backfills()).toBe(1);
      expect(rows.filter((r) => r.feedStatus === "sent").length).toBe(3);
      expect(host.textContent).toContain("Stopped after 3 of 4");
    });

    it("Stop pressed during the rate-limit wait does not retry", async () => {
      rateOnce = true;
      await mount();
      await tickFour();
      await click(button("Send Selected to Target"));
      await tick(0);
      await click(button("Stop After This Batch"));
      await tick(30000);
      expect(backfills()).toBe(1);
      expect(rows.filter((r) => r.feedStatus === "sent").length).toBe(0);
    });

    it("skipping while the next page is loading still ends with every remaining video", async () => {
      rows = [];
      for (let n = 1; n <= 120; n += 1) rows.push(video(n));
      await mount();
      let release = () => {};
      listGate = new Promise<void>((resolve) => { release = resolve; });
      await click(button("Load More"));
      await tick(0);
      await click(box("Video 1")); await click(box("Video 2")); await click(box("Video 3"));
      await click(button("Skip Selected"));
      await tick(0);
      release();
      await tick(0);
      await tick(0);
      expect(host.querySelectorAll("tbody tr").length).toBe(97);
      await click(button("Load More"));
      await tick(0);
      expect(host.querySelectorAll("tbody tr").length).toBe(117);
      expect(host.querySelector('[data-testid="feed-count"]')?.textContent).toBe("117 of 117 videos · 0 ticked");
    });
  });

  it("while the project's holdings are still unknown, an empty list does not claim anything was sent", async () => {
    rows = [video(1, { feedStatus: "sent" })];
    let release = () => {};
    let held = false;
    const real = (window as unknown as { App: { api: (p: string, o?: unknown) => Promise<unknown> } }).App.api;
    (window as unknown as { App: { api: unknown } }).App.api = async (path: string, o?: unknown) => {
      if (path.includes("limit=1&") && !held) { held = true; await new Promise<void>((r) => { release = r; }); }
      return real(path, o);
    };
    await mount();
    await settle();
    const text = host.querySelector('[data-testid="feed-empty"]')?.textContent || "";
    expect(text).not.toContain("Everything bookmarked has been sent");
    expect(text).toMatch(/Checking/);
    release();
    await settle();
    expect(host.querySelector('[data-testid="feed-empty"]')?.textContent).toMatch(/sent, skipped or marked unavailable/);
  });

  it("when the holdings cannot be read, the empty list says so", async () => {
    rows = [video(1, { feedStatus: "sent" })];
    const real = (window as unknown as { App: { api: (p: string, o?: unknown) => Promise<unknown> } }).App.api;
    (window as unknown as { App: { api: unknown } }).App.api = async (path: string, o?: unknown) => {
      if (path.includes("limit=1&")) throw new Error("down");
      return real(path, o);
    };
    await mount();
    await settle();
    const text = host.querySelector('[data-testid="feed-empty"]')?.textContent || "";
    expect(text).toMatch(/could not be read/);
    expect(text).not.toContain("Everything bookmarked has been sent");
  });

  const wrapApi = (fn: (real: (p: string, o?: { method?: string; body?: string }) => Promise<unknown>, path: string, o?: { method?: string; body?: string }) => Promise<unknown>) => {
    const app = (window as unknown as { App: { api: (p: string, o?: { method?: string; body?: string }) => Promise<unknown> } }).App;
    const real = app.api;
    app.api = (path, o) => fn(real, path, o);
  };
  const setStatus = async (value: string) => {
    const select = host.querySelector('select[aria-label="Status"]') as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
  };

  it("an old tag error does not stop the next page loading after the first page is cleared", async () => {
    wrapApi(async (real, path, o) => {
      if (path === "/api/activity-items/tags") throw new Error("tag service down");
      return real(path, o);
    });
    await mount();
    await click(box("Video 1"));
    // Type a tag name so the tag call is actually made.
    const tagInput = host.querySelector('input[aria-label="Tag for ticked videos"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(tagInput, "tennis");
      tagInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("Tag Ticked"));
    await settle();
    expect(host.textContent).toContain("tag service down");
    await click(host.querySelector('input[aria-label="Tick all videos shown"]'));
    await click(button("Skip Selected"));
    await settle();
    // 10 videos were still New behind the first page: they must show, not a blank list.
    expect(host.querySelectorAll("tbody tr").length).toBe(10);
    expect(rows.filter((r) => r.feedStatus === "new").length).toBe(10);
  });

  it("Skip Selected leaves a Sent video alone and says how many it left", async () => {
    rows[0].feedStatus = "sent";
    await mount();
    await setStatus("all");
    await click(host.querySelector('input[aria-label="Tick all videos shown"]'));
    await click(button("Skip Selected"));
    await settle();
    expect(rows[0].feedStatus).toBe("sent");
    expect(rows[1].feedStatus).toBe("skipped");
    expect(host.textContent).toMatch(/1 not New was left alone/);
  });

  it("skipping while the next page is on its way still ends with every video shown", async () => {
    rows = rows.slice(0, 55).concat(Array.from({ length: 65 }, (_, i) => video(100 + i)));
    let release!: () => void;
    wrapApi(async (real, path, o) => {
      const answer = await real(path, o);
      if (path === "/api/activity-items/feed-status") await new Promise<void>((r) => { release = r; });
      return answer;
    });
    await mount();
    await click(box("Video 1")); await click(box("Video 2")); await click(box("Video 3"));
    await click(button("Skip Selected"));
    await click(button("Load More"));
    await settle();
    release();
    await settle();
    // 120 videos, 3 skipped: all 117 must be reachable.
    while (button("Load More")) { await click(button("Load More")); await settle(); }
    expect(host.querySelectorAll("tbody tr").length).toBe(117);
    expect(host.querySelector('[data-testid="feed-count"]')?.textContent).toBe("117 of 117 videos · 0 ticked");
  });

  it("more than 500 ticked are skipped in batches, none refused", async () => {
    rows = Array.from({ length: 520 }, (_, i) => video(i + 1));
    await mount();
    while (button("Load More")) { await click(button("Load More")); await settle(); }
    await click(host.querySelector('input[aria-label="Tick all videos shown"]'));
    await click(button("Skip Selected"));
    await settle();
    expect(rows.filter((r) => r.feedStatus === "skipped").length).toBe(520);
    expect(calls.filter((c) => c.includes("feed-status")).length).toBe(2);
  });
});
