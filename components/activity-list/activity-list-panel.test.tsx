// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ActivityListPanel, {
  countLine,
  tagResultMessage,
  emptyMessage,
  listQuery,
  NO_FILTERS,
  type ActivityItem,
  type ActivityTag,
} from "./activity-list-panel";

/**
 * SC-1136. The screen runs against a fake /api/activity-items that keeps the
 * rows and tags, so "tagged" is read back from the fake's store (a remount is
 * the reload), not from the screen's own state.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Row = { id: string; kind: string; url: string; title: string; source: string; lastSeenAt: string; tagIds: string[]; linkedName?: string; linkedMissing?: boolean; linkedSocialContactId?: string };

function makeRows(): Row[] {
  const rows: Row[] = [];
  for (let n = 1; n <= 60; n += 1) {
    rows.push({
      id: `i${String(n).padStart(2, "0")}`,
      kind: n % 3 === 0 ? "video" : "site",
      url: `https://example.com/${n}`,
      title: `Item ${n}`,
      source: "chrome",
      lastSeenAt: new Date(Date.UTC(2026, 11, 22, 12, 0, 0) - n * 3600_000).toISOString(),
      tagIds: [],
    });
  }
  return rows;
}

describe("helpers", () => {
  it("the query carries only the filters that are set", () => {
    expect(listQuery(NO_FILTERS, 0)).toBe("limit=50&offset=0");
    const q = new URLSearchParams(listQuery({ kind: "video", from: "2026-12-01", to: "", tag: "t1", q: " cats " }, 50, "America/Denver"));
    expect(q.get("kind")).toBe("video");
    expect(q.get("tag")).toBe("t1");
    expect(q.get("q")).toBe("cats");
    expect(q.get("offset")).toBe("50");
    expect(q.has("to")).toBe(false);
  });

  it("empty states say why and name the filter", () => {
    const tags: ActivityTag[] = [{ id: "t1", tag: "junior tennis" }];
    expect(emptyMessage(NO_FILTERS, tags)).toMatch(/No activity items yet\. Phoebe sends them once 'project\.activity\.add' is turned on/);
    expect(emptyMessage({ ...NO_FILTERS, tag: "t1" }, tags)).toBe("No items tagged 'junior tennis'.");
    expect(emptyMessage({ ...NO_FILTERS, kind: "video" }, tags)).toBe("No items match those filters.");
  });

  it("the count says what is shown", () => {
    expect(countLine(50, 60, 2)).toBe("50 of 60 items · 2 ticked");
    expect(countLine(1, 1, 0)).toBe("1 of 1 item · 0 ticked");
  });
});

describe("screen", () => {
  let host: HTMLDivElement;
  let root: Root;
  let rows: Row[];
  let tags: ActivityTag[];
  let calls: string[];
  let failTag = false;

  const toItem = (r: Row): ActivityItem => ({
    id: r.id, kind: r.kind, url: r.url, title: r.title, source: r.source, lastSeenAt: r.lastSeenAt,
    linkedName: r.linkedName, linkedMissing: r.linkedMissing, linkedSocialContactId: r.linkedSocialContactId,
    tags: r.tagIds.map((id) => tags.find((t) => t.id === id)!).sort((a, b) => a.tag.localeCompare(b.tag)),
  });

  beforeEach(() => {
    rows = makeRows();
    tags = [];
    calls = [];
    failTag = false;
    (window as unknown as { App: unknown }).App = {
      api: async (path: string, options?: { method?: string; body?: string }) => {
        calls.push(`${options?.method || "GET"} ${path}`);
        if (path.startsWith("/api/activity-tags")) return { data: tags.map((t) => ({ ...t })) };
        if (path === "/api/activity-items/tags") {
          if (failTag) throw new Error("database said no");
          const body = JSON.parse(options!.body!);
          const unknownTags = (body.remove as string[]).filter((r) => !tags.some((t) => t.id === r || t.tag === r));
          body.remove = (body.remove as string[]).filter((r) => !unknownTags.includes(r));
          let tagged = 0;
          let alreadyTagged = 0;
          let untagged = 0;
          for (const ref of body.add) {
            if (!tags.some((t) => t.id === ref || t.tag === ref)) tags.push({ id: `t${tags.length + 1}`, tag: ref });
          }
          const find = (ref: string) => tags.find((t) => t.id === ref || t.tag === ref)!.id;
          for (const id of body.itemIds as string[]) {
            const row = rows.find((r) => r.id === id)!;
            for (const ref of body.add) {
              if (row.tagIds.includes(find(ref))) alreadyTagged += 1;
              else { row.tagIds.push(find(ref)); tagged += 1; }
            }
            const before = row.tagIds.length;
            row.tagIds = row.tagIds.filter((t) => !body.remove.map(find).includes(t));
            untagged += before - row.tagIds.length;
          }
          return { data: { tagged, alreadyTagged, untagged, notFound: [], unknownTags, items: (body.itemIds as string[]).map((id) => ({ id, tags: toItem(rows.find((r) => r.id === id)!).tags })) } };
        }
        const q = new URLSearchParams(path.split("?")[1] || "");
        let list = rows.filter((r) => (!q.get("kind") || r.kind === q.get("kind")) && (!q.get("tag") || r.tagIds.includes(q.get("tag")!)));
        const total = list.length;
        const offset = Number(q.get("offset") || 0);
        const limit = Number(q.get("limit") || 50);
        list = list.slice(offset, offset + limit);
        return { data: { items: list.map(toItem), total, hasMore: offset + list.length < total } };
      },
    };
    host = document.createElement("div");
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  async function settle() {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { await Promise.resolve(); });
  }
  async function mount() {
    root = createRoot(host);
    await act(async () => { root.render(<ActivityListPanel />); });
    await settle();
  }
  const count = () => host.querySelector('[data-testid="activity-count"]')?.textContent;
  const rowCount = () => host.querySelectorAll("tbody tr").length;
  async function pick(label: string, value: string) {
    const el = host.querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
      setter.call(el, value);
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
  }
  async function typeInto(selector: string, value: string) {
    const el = host.querySelector(selector) as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  async function click(el: Element) {
    await act(async () => { (el as HTMLElement).click(); });
    await settle();
  }

  it("shows the first page, and Load more brings the next", async () => {
    await mount();
    expect(rowCount()).toBe(50);
    expect(count()).toBe("50 of 60 items · 0 ticked");
    const more = [...host.querySelectorAll("button")].find((b) => b.textContent === "Load more")!;
    await click(more);
    expect(rowCount()).toBe(60);
    expect(calls.some((c) => c.includes("offset=50"))).toBe(true);
    expect(host.textContent).toMatch(/End of the list\./);
  });

  it("a flagged profile shows the person's current name and opens their profile link (SC-1137)", async () => {
    rows[0] = { ...rows[0], kind: "profile", url: "https://www.linkedin.com/in/ada", title: "Ada Lovelace", linkedName: "Ada King", linkedSocialContactId: "c1" };
    await mount();
    const link = host.querySelector('a[href="https://www.linkedin.com/in/ada"]') as HTMLAnchorElement;
    expect(link.textContent).toBe("Ada King");
    expect(link.closest("td")?.textContent).toMatch(/linked to a person in your DM list/);
    // A person with a blank name still exists: not "no longer in your DM list".
    rows[0].linkedName = "";
    act(() => root.unmount());
    await mount();
    expect(host.textContent).not.toMatch(/no longer in your DM list/);
    rows[0].linkedMissing = true;
    act(() => root.unmount());
    await mount();
    expect(host.textContent).toMatch(/linked to a person no longer in your DM list/);
  });

  it("kind and tag filters narrow the list, together narrowing further", async () => {
    rows[2].tagIds = ["t1"]; // item 3: video
    rows[3].tagIds = ["t1"]; // item 4: site
    tags = [{ id: "t1", tag: "pitch" }];
    await mount();
    await pick("Kind", "video");
    expect(count()).toBe("20 of 20 items · 0 ticked");
    expect([...host.querySelectorAll("tbody tr td:nth-child(2)")].every((td) => td.textContent === "video")).toBe(true);
    await pick("Tag", "t1");
    expect(count()).toBe("1 of 1 item · 0 ticked");
    await pick("Kind", "");
    expect(count()).toBe("2 of 2 items · 0 ticked");
  });

  it("an empty tag filter names the tag", async () => {
    tags = [{ id: "t1", tag: "junior tennis" }];
    await mount();
    await pick("Tag", "t1");
    expect(host.textContent).toMatch(/No items tagged 'junior tennis'\./);
  });

  it("tagging three ticked rows tags all three and survives a reload", async () => {
    await mount();
    for (const n of [1, 2, 3]) {
      await click(host.querySelector(`input[aria-label="Tick Item ${n}"]`)!);
    }
    expect(count()).toBe("50 of 60 items · 3 ticked");
    await typeInto('input[aria-label="Tag for ticked rows"]', "pitch");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Tag Ticked")!);
    expect(rows.filter((r) => r.tagIds.length).map((r) => r.id)).toEqual(["i01", "i02", "i03"]);
    expect(tags.map((t) => t.tag)).toEqual(["pitch"]);
    act(() => root.unmount());
    await mount();
    expect(host.querySelectorAll(".activity-list-chip").length).toBe(3);
    await pick("Tag", "t1");
    expect(count()).toBe("3 of 3 items · 0 ticked");
  });

  it("a tag can be taken off one row", async () => {
    tags = [{ id: "t1", tag: "pitch" }];
    rows[0].tagIds = ["t1"];
    await mount();
    await click(host.querySelector('button[aria-label^="Remove tag pitch"]')!);
    expect(rows[0].tagIds).toEqual([]);
    expect(host.querySelectorAll(".activity-list-chip").length).toBe(0);
  });

  it("taking a tag off by its chip names the tag, not its id", async () => {
    tags = [{ id: "t1", tag: "pitch" }];
    rows[0].tagIds = ["t1"];
    await mount();
    await click(host.querySelector('button[aria-label^="Remove tag pitch"]')!);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Took "pitch" off 1 item.');
  });

  it("untagging a tag that does not exist says so instead of claiming it removed it", async () => {
    await mount();
    await click(host.querySelector('input[aria-label="Tick Item 1"]')!);
    await typeInto('input[aria-label="Tag for ticked rows"]', "junoir");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Untag Ticked")!);
    const text = host.querySelector('[role="status"]')?.textContent || "";
    expect(text).toMatch(/There is no tag "junoir"/);
    expect(text).toMatch(/Nothing changed/);
    expect(text).not.toMatch(/Took/);
  });

  it("a failed tag-list read stays on screen after the list loads", async () => {
    const real = (window as unknown as { App: { api: (p: string, o?: unknown) => Promise<unknown> } }).App.api;
    (window as unknown as { App: unknown }).App = {
      api: async (path: string, o?: unknown) => {
        if (path.startsWith("/api/activity-tags")) throw new Error("tags down");
        return real(path, o);
      },
    };
    await mount();
    expect(rowCount()).toBe(50);
    expect(host.textContent).toMatch(/tag list could not be read.*tags down/);
  });

  it("a page that adds nothing new does not stop the next page loading", async () => {
    await mount();
    // Ten new items arrive newest-first, shifting everything down by ten.
    const fresh = Array.from({ length: 10 }, (_, k) => ({ ...rows[0], id: `n${k}`, title: `New ${k}`, url: `https://new/${k}` }));
    rows = [...fresh, ...rows];
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Load more")!);
    expect(host.textContent).toMatch(/Item 60/);
  });

  it("tag messages come from the server's counts", () => {
    expect(tagResultMessage({ tagged: 2, alreadyTagged: 1 }, { add: ["a"], remove: [] })).toBe('Tagged 2 items "a". 1 item already had "a".');
    expect(tagResultMessage({}, { add: [], remove: ["x"] })).toBe("Nothing changed.");
  });

  it("a tag change that fails says so and changes nothing on screen", async () => {
    await mount();
    await click(host.querySelector('input[aria-label="Tick Item 1"]')!);
    failTag = true;
    await typeInto('input[aria-label="Tag for ticked rows"]', "pitch");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Tag Ticked")!);
    expect(host.textContent).toMatch(/did not save, so nothing was changed: database said no/);
    expect(host.querySelectorAll(".activity-list-chip").length).toBe(0);
  });

  it("untagging while filtered by that tag starts the list over from the top", async () => {
    for (let n = 0; n < 60; n += 1) rows[n].tagIds = ["t1"];
    tags = [{ id: "t1", tag: "pitch" }];
    await mount();
    await pick("Tag", "t1");
    expect(rowCount()).toBe(50);
    for (const n of [1, 2, 3, 4, 5]) await click(host.querySelector(`input[aria-label="Tick Item ${n}"]`)!);
    await typeInto('input[aria-label="Tag for ticked rows"]', "pitch");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Untag Ticked")!);
    // The five rows left the filter; the list was read again from offset 0, so none are skipped.
    expect(count()).toBe("50 of 55 items · 0 ticked");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Load more")!);
    expect(rowCount()).toBe(55);
    expect(host.textContent).toMatch(/Item 60/);
  });

  it("when the admin app is not ready it says so instead of loading forever", async () => {
    (window as unknown as { App: unknown }).App = {};
    await mount();
    expect(host.textContent).not.toMatch(/Loading the activity list/);
    expect(host.textContent).toMatch(/admin app is still loading/);
  });

  it("the row action and the search box carry plain labels", async () => {
    await mount();
    expect(host.textContent).toMatch(/\+ Tag/);
    expect([...host.querySelectorAll("label")].some((l) => /^Search/.test(l.textContent || ""))).toBe(true);
    expect([...host.querySelectorAll("label")].some((l) => /^Tag\b/.test(l.textContent || "") && l.querySelector("input"))).toBe(true);
  });

  it("is not read while an ancestor tab panel is hidden", async () => {
    const wrap = document.createElement("div");
    wrap.className = "hidden";
    wrap.appendChild(host);
    document.body.appendChild(wrap);
    await mount();
    expect(calls.some((c) => c.includes("/api/activity-items?"))).toBe(false);
    wrap.remove();
    document.body.appendChild(host);
  });

  it("an empty project says how items arrive", async () => {
    rows = [];
    await mount();
    expect(host.textContent).toMatch(/No activity items yet\. Phoebe sends them/);
  });
});
