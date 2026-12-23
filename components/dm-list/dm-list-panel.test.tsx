// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import DmListPanel, {
  countLine,
  emptyMessage,
  filterContacts,
  importSummary,
  cannotFlagReason,
  flagItem,
  tickedCsv,
  tickedText,
  type DmContact,
} from "./dm-list-panel";

/**
 * SC-991. The screen runs against a fake /api/engage/social-contacts that
 * keeps the rows, so "ticked" is read back from the fake's store (a remount is
 * the reload), not from the screen's own state.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const person = (over: Partial<DmContact>): DmContact => ({
  id: "1", platform: "LinkedIn", name: "Ada Lovelace", headline: "Founder",
  profileUrl: "https://www.linkedin.com/in/ada", handle: "", selected: false, ...over,
});

const ALL: DmContact[] = [
  person({ id: "1" }),
  person({ id: "2", name: "Grace Hopper", selected: true, profileUrl: "https://www.linkedin.com/in/grace" }),
  person({ id: "3", name: 'Bo "B" Bluesky', platform: "Bluesky", profileUrl: "", handle: "bo.bsky.social", selected: true }),
];

describe("helpers", () => {
  it("filters narrow the list and the count describes what is shown", () => {
    const f = { platform: "", search: "", tickedOnly: false };
    expect(countLine(filterContacts(ALL, f))).toBe("3 people · 2 ticked");
    expect(filterContacts(ALL, { ...f, platform: "Bluesky" }).map((c) => c.id)).toEqual(["3"]);
    expect(filterContacts(ALL, { ...f, search: "grace" }).map((c) => c.id)).toEqual(["2"]);
    expect(filterContacts(ALL, { ...f, tickedOnly: true }).map((c) => c.id)).toEqual(["2", "3"]);
    expect(countLine([ALL[0]])).toBe("1 person · 0 ticked");
  });

  it("empty states say why and name the filter", () => {
    const f = { platform: "", search: "", tickedOnly: false };
    expect(emptyMessage(0, f)).toMatch(/No contacts yet\. Import a file from LinkedIn/);
    expect(emptyMessage(3, { ...f, platform: "X", tickedOnly: true })).toMatch(/No people on X that are ticked/);
    expect(emptyMessage(3, { ...f, search: "zed" })).toMatch(/named "zed"/);
  });

  it("ticked CSV and text hold exactly the ticked people, quoted properly", () => {
    expect(tickedCsv(ALL)).toBe(
      'Name,Platform,Profile link\r\nGrace Hopper,LinkedIn,https://www.linkedin.com/in/grace\r\n"Bo ""B"" Bluesky",Bluesky,@bo.bsky.social\r\n'
    );
    expect(tickedText(ALL).split("\n")).toHaveLength(2);
    expect(tickedText([ALL[0]])).toBe("");
  });

  it("the import summary accounts for every outcome", () => {
    expect(importSummary({ platform: "X", total: 5, added: 3, alreadyHad: 0, repeatsInFile: 1, skipped: [{ line: 4, reason: "no name" }, { line: 5, reason: "no profile link or handle for Linus" }] }))
      .toBe("Added 3 people · already had 0 · 1 repeated in the file · skipped 2 (1 with no name, 1 with no profile link or handle).");
  });
});

describe("screen", () => {
  let host: HTMLDivElement;
  let root: Root;
  let store: DmContact[];
  let failTick = false;

  beforeEach(() => {
    store = ALL.map((c) => ({ ...c, selected: false }));
    failTick = false;
    (window as unknown as { App: unknown }).App = {
      api: async (path: string, options?: { method?: string; body?: string }) => {
        const m = /social-contacts\/([^/]+)$/.exec(path);
        if (m && options?.method === "PATCH") {
          if (failTick) throw new Error("database said no");
          const row = store.find((c) => c.id === decodeURIComponent(m[1]))!;
          row.selected = JSON.parse(options.body!).selected;
          return { data: { ...row } };
        }
        return { data: store.map((c) => ({ ...c })) };
      },
    };
    host = document.createElement("div");
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  async function mount() {
    root = createRoot(host);
    await act(async () => { root.render(<DmListPanel />); });
    await act(async () => { await Promise.resolve(); });
  }

  it("ticking saves, survives a remount, and Ticked only shows it", async () => {
    await mount();
    expect(host.querySelector('[data-testid="dm-count"]')?.textContent).toBe("3 people · 0 ticked");
    const box = host.querySelector('input[aria-label="Message Ada Lovelace"]') as HTMLInputElement;
    await act(async () => { box.click(); });
    expect(store.find((c) => c.id === "1")!.selected).toBe(true);
    act(() => root.unmount());
    await mount();
    expect((host.querySelector('input[aria-label="Message Ada Lovelace"]') as HTMLInputElement).checked).toBe(true);
    const only = [...host.querySelectorAll('input[type="checkbox"]')].find((el) => el.parentElement?.textContent?.includes("Ticked Only")) as HTMLInputElement;
    await act(async () => { only.click(); });
    expect(host.querySelector('[data-testid="dm-count"]')?.textContent).toBe("1 person · 1 ticked");
  });

  it("a tick that fails to save is put back and says so", async () => {
    await mount();
    failTick = true;
    const box = host.querySelector('input[aria-label="Message Ada Lovelace"]') as HTMLInputElement;
    await act(async () => { box.click(); });
    expect((host.querySelector('input[aria-label="Message Ada Lovelace"]') as HTMLInputElement).checked).toBe(false);
    expect(host.textContent).toMatch(/did not save, so it was put back: database said no/);
  });

  it("a slow reply to an earlier tick cannot overwrite a newer click on the same row", async () => {
    await mount();
    const resolvers: Array<() => void> = [];
    const api = (window as unknown as { App: { api: (p: string, o?: { method?: string; body?: string }) => Promise<unknown> } }).App;
    const original = api.api;
    api.api = (path, options) => {
      if (options?.method === "PATCH") {
        const wanted = JSON.parse(options.body!).selected;
        return new Promise((resolve) => {
          resolvers.push(() => resolve({ data: { ...store[0], selected: wanted } }));
        });
      }
      return original(path, options);
    };
    const box = () => host.querySelector('input[aria-label="Message Ada Lovelace"]') as HTMLInputElement;
    await act(async () => { box().click(); });
    await act(async () => { box().click(); });
    // the first (stale) reply arrives last and says "ticked"; the box must stay as last clicked
    await act(async () => { resolvers[1](); });
    await act(async () => { resolvers[0](); });
    expect(box().checked).toBe(false);
  });

  it("an empty project shows the explained empty state", async () => {
    store = [];
    await mount();
    expect(host.textContent).toMatch(/No contacts yet\. Import a file/);
  });

  describe("Flag (SC-1137)", () => {
    // A fake /api/activity-items that keeps ONE row per URL, like the real store.
    let activity: Array<{ url: string; kind: string; title: string; linkedSocialContactId: string }>;
    let posts: number;
    let refuseFlag: string;

    beforeEach(() => {
      activity = [];
      posts = 0;
      refuseFlag = "";
      const base = (window as unknown as { App: { api: (p: string, o?: unknown) => Promise<unknown> } }).App.api;
      (window as unknown as { App: { api: unknown } }).App.api = async (path: string, options?: { method?: string; body?: string }) => {
        if (path === "/api/activity-items/flagged-profiles") {
          return { data: { socialContactIds: activity.map((a) => a.linkedSocialContactId) } };
        }
        if (path === "/api/activity-items" && options?.method === "POST") {
          posts += 1;
          if (refuseFlag === "__saved_nothing__") return { data: { added: 0, updated: 0, unchanged: 1, linked: 0, refused: [] } };
          if (refuseFlag) return { data: { added: 0, refused: [{ reason: refuseFlag }] } };
          for (const it of JSON.parse(options.body!).items) {
            if (!activity.some((a) => a.url === it.url)) activity.push(it);
          }
          return { data: { added: 1, linked: 0, refused: [] } };
        }
        return base(path, options);
      };
    });

    const flagButton = (name: string) => ([...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === `Flag ${name}`) as HTMLButtonElement | undefined) ?? null;

    it("flagging creates one profile item linked by id, and the button then says Flagged", async () => {
      await mount();
      await act(async () => { flagButton("Ada Lovelace")!.click(); });
      expect(activity).toHaveLength(1);
      expect(activity[0]).toMatchObject({
        kind: "profile", url: "https://www.linkedin.com/in/ada", title: "Ada Lovelace", linkedSocialContactId: "1",
      });
      expect(flagButton("Ada Lovelace")).toBeNull();
      expect(host.textContent).toMatch(/Flagged Ada Lovelace/);
      // a remount re-reads who is flagged from the server
      act(() => root.unmount());
      await mount();
      expect(flagButton("Ada Lovelace")).toBeNull();
      expect(flagButton("Grace Hopper")).not.toBeNull();
      expect(posts).toBe(1);
    });

    it("a person with no profile link cannot be flagged, and says why", async () => {
      await mount();
      const button = flagButton('Bo "B" Bluesky')!;
      expect(button.disabled).toBe(true);
      expect(button.title).toMatch(/no profile link/);
      expect(cannotFlagReason(ALL[2])).toMatch(/no profile link/);
      expect(cannotFlagReason(ALL[0])).toBe("");
      expect(flagItem(ALL[0]).linkedSocialContactId).toBe("1");
    });

    it("a reply that saved nothing does not read as Flagged", async () => {
      refuseFlag = "__saved_nothing__";
      await mount();
      await act(async () => { flagButton("Ada Lovelace")!.click(); });
      expect(flagButton("Ada Lovelace")).not.toBeNull();
      expect(host.textContent).toMatch(/Ada Lovelace was not flagged: the list did not confirm it saved/);
    });

    it("a refused flag leaves the button and says why", async () => {
      refuseFlag = "linkedSocialContactId is not a person in this project";
      await mount();
      await act(async () => { flagButton("Ada Lovelace")!.click(); });
      expect(flagButton("Ada Lovelace")).not.toBeNull();
      expect(host.textContent).toMatch(/Ada Lovelace was not flagged: linkedSocialContactId is not a person/);
    });

    it("when the item is deleted in the Activity list, the next load shows the Flag button again", async () => {
      host.className = "app-page";
      await mount();
      await act(async () => { flagButton("Ada Lovelace")!.click(); });
      expect(flagButton("Ada Lovelace")).toBeNull();
      activity = [];
      await act(async () => { host.classList.add("hidden"); await Promise.resolve(); });
      await act(async () => { host.classList.remove("hidden"); await Promise.resolve(); });
      await act(async () => { await Promise.resolve(); });
      expect(flagButton("Ada Lovelace")).not.toBeNull();
    });
  });
});
