// @vitest-environment jsdom
import { act, Simulate } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FootagePanel from "./footage-panel";
import { cutawayPlan, boxToCrop, enlargementFactor, enlargementNote, moveCrop, resizeCrop } from "./hand-edit-view";
// The server's own rules, so the stand-in refuses exactly what the real one does.
import handEditList from "../../lib/handEditList.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RECORDINGS = [
  { id: "rec-a", fileName: "court.MOV", durationS: 90, driveUrl: "https://drive.google.com/file/d/a/view", width: 1920, height: 1080, hasDriveFile: true },
  { id: "rec-b", fileName: "coach.MOV", durationS: 45.9, driveUrl: null, width: null, height: null, hasDriveFile: false },
];
const FOOTAGE = {
  totalSources: 2,
  undated: 0,
  newestAddedAt: "",
  stateCounts: {},
  lanes: [],
  truncated: false,
  readLimit: 1000,
  sessions: [
    { id: "s1", title: "Match day", recordedAt: "", state: "", sources: [RECORDINGS[0]] },
    { id: "s2", title: "Adult clinic", recordedAt: "", state: "", sources: [RECORDINGS[1]] },
  ].map((s) => ({
    ...s,
    sources: s.sources.map((r) => ({
      lane: "iphone", layerRole: "subject", state: "probed", date: "",
      dateSource: "none", transcript: { state: "not_yet", reason: "" },
      ...r,
    })),
  })),
};

const BACKDROPS = [{ id: "studio", title: "Studio wall", kind: "image" }, { id: "loop", title: "City loop", kind: "video" }];

type Stored = { id: string; name: string; formatVersion: number; items: any[]; updatedAt: string };

let stored: Stored[] = [];
let proposals: Record<string, string> = {};
let writes: { path: string; body: any }[] = [];
let container: HTMLDivElement;
let root: Root | null = null;

async function serve(path: string, options?: RequestInit): Promise<Record<string, any>> {
  if (path.startsWith("/api/studio/footage")) return { ok: true, data: FOOTAGE };
  if (path.endsWith("/transcript")) {
    return { ok: true, data: { state: "done", reason: "", segments: [{ start: 12.9, end: 18, text: "Today we talk about serving." }] } };
  }
  if (path === "/api/studio/hand-edits/music") {
    return { ok: true, data: { tracks: [{ id: "inspired", title: "Inspired", artist: "Kevin MacLeod", mood: "hopeful", lengthS: 286 }] } };
  }
  if (path === "/api/studio/hand-edits/backdrops") return { ok: true, data: { backdrops: BACKDROPS } };
  const one = path.match(/^\/api\/studio\/hand-edits\/([^/]+)$/);
  if (options?.method === "POST") {
    const body = JSON.parse(String(options.body));
    writes.push({ path, body });
    const recordings = new Map(RECORDINGS.map((r) => [r.id, { projectId: "p1", durationS: r.durationS }]));
    const checked = handEditList.checkHandEdit(body, { projectId: "p1", recordings, backdrops: { backdrops: BACKDROPS } });
    if (!checked.ok) throw new Error(checked.error);
    const edit = { id: one ? one[1] : `edit-${stored.length + 1}`, ...checked.value, updatedAt: "2026-12-10T10:00:00Z" } as Stored;
    stored = [edit, ...stored.filter((e) => e.id !== edit.id)];
    return { ok: true, data: edit };
  }
  if (one) return { ok: true, data: JSON.parse(JSON.stringify(stored.find((e) => e.id === one[1]))) };
  if (path === "/api/studio/hand-edits") return { ok: true, data: { edits: JSON.parse(JSON.stringify(stored)), truncated: false, labelSuggestions: proposals } };
  return { ok: true, data: {} };
}
const api = vi.fn(serve);

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

const all = <T extends Element = HTMLElement>(testId: string) =>
  Array.from(container.querySelectorAll<Element>(`[data-testid="${testId}"]`)) as T[];
const one = <T extends Element = HTMLElement>(testId: string) => all<T>(testId)[0];
const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

async function press(el: Element) {
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
}

async function type(el: Element, value: string) {
  await act(async () => { Simulate.change(el, { target: { value } } as never); });
}

async function mount() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<FootagePanel />); });
  await flush();
  await press(one("studio-screen-editor"));
}

function unmount() {
  act(() => root?.unmount());
  root = null;
  container.remove();
}

async function addClip(recordingId: string) {
  await type(one("studio-handedit-recording"), recordingId);
  await press(one("studio-handedit-add"));
}

const times = () => all("studio-handedit-clip").map((clip) => [
  clip.querySelector(".studio-handedit-title")!.textContent,
  clip.querySelector<HTMLInputElement>('[data-testid="studio-handedit-in"]')!.value,
  clip.querySelector<HTMLInputElement>('[data-testid="studio-handedit-out"]')!.value,
]);

async function trim(index: number, from: string, to: string) {
  await type(all("studio-handedit-in")[index], from);
  await type(all("studio-handedit-out")[index], to);
}

const total = () => one("studio-handedit-total").textContent;

beforeEach(() => {
  stored = [];
  writes = [];
  api.mockClear();
  (window as any).App = { api, state: { currentProjectId: "p1" } };
});

afterEach(() => {
  if (root) unmount();
  delete (window as any).App;
  vi.restoreAllMocks();
});

describe("Footage › Editor", () => {
  it("says why the list is empty", async () => {
    await mount();
    expect(one("studio-handedit-empty").textContent).toBe("No hand-made edits yet in this project.");
  });

  it("adds clips from two recordings, trims, reorders, saves, and shows the same after a reload", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await addClip("rec-b");
    await addClip("rec-a");
    // A new clip is the whole recording.
    expect(times().map((c) => c.slice(1))).toEqual([["0:00", "1:30"], ["0:00", "0:45.9"], ["0:00", "1:30"]]);

    await trim(0, "0:10", "0:20");
    await trim(1, "0:05.5", "0:15.5");
    await trim(2, "1:00", "1:30");
    expect(total()).toBe("Total length 0:50");
    await press(button("Move Clip 3 (court.MOV) up"));
    await press(button("Move Clip 1 (court.MOV) down"));
    const wanted = [["1. court.MOV", "1:00", "1:30"], ["2. court.MOV", "0:10", "0:20"], ["3. coach.MOV", "0:05.5", "0:15.5"]];
    expect(times()).toEqual(wanted);

    await press(one("studio-handedit-save"));
    expect(writes[0].body.items).toEqual([
      { type: "clip", source_id: "rec-a", in_s: 60, out_s: 90 },
      { type: "clip", source_id: "rec-a", in_s: 10, out_s: 20 },
      { type: "clip", source_id: "rec-b", in_s: 5.5, out_s: 15.5 },
    ]);
    expect(one("studio-handedit-readback").textContent).toContain("Read back from the database");
    expect(one("studio-handedit-readback").textContent).toContain("coach.MOV: 0:05.5 to 0:15.5");

    // A second Save writes the same edit, never a copy.
    await press(one("studio-handedit-save"));
    expect(writes[1].path).toBe("/api/studio/hand-edits/edit-1");
    expect(stored).toHaveLength(1);

    unmount();
    await mount();
    await press(one("studio-handedit-open"));
    expect(times()).toEqual(wanted);
    expect(total()).toBe("Total length 0:50");
  });

  it("removes a clip", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await addClip("rec-b");
    await press(button("Remove Clip 1 (court.MOV)"));
    expect(times().map((c) => c[0])).toEqual(["1. coach.MOV"]);
  });

  it.each([
    ["0:00", "2:00", "Clip 2 (coach.MOV): its out point 2:00 is past the end of the recording (0:45.9)."],
    ["0:40", "0:20", "Clip 2 (coach.MOV): its in point 0:40 must be before its out point 0:20."],
    ["soon", "0:20", 'Clip 2 (coach.MOV): the in time "soon" is not a time'],
  ])("refuses in %s, out %s, naming the clip and why, and writes nothing", async (from, to, sentence) => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await addClip("rec-b");
    await trim(1, from, to);
    await press(one("studio-handedit-save"));
    expect(one("studio-handedit-refusal").textContent).toContain(`Not saved. ${sentence}`);
    expect(writes).toHaveLength(0);
  });

  it("keeps a title card and text overlays through a save", async () => {
    const items = [
      { type: "title_card", text: "Delray", seconds: 3 },
      { type: "clip", source_id: "rec-a", in_s: 1, out_s: 9, overlays: [{ text: "Court one", start_s: 1, end_s: 5, position: "bottom" }] },
    ];
    stored = [{ id: "edit-9", name: "Old", formatVersion: 1, items, updatedAt: "" }];
    await mount();
    await press(one("studio-handedit-open"));
    await type(one("studio-handedit-name"), "Renamed");
    await press(one("studio-handedit-save"));
    expect(writes[0].body).toEqual({ name: "Renamed", items });
  });

  it("does not give a second edit the first one's id when its save answers late", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    let answer = () => {};
    api.mockImplementationOnce(async (path, options) => {
      await new Promise<void>((resolve) => { answer = resolve; });
      return serve(path, options);
    });
    await press(one("studio-handedit-save"));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await press(one("studio-handedit-new"));
    await addClip("rec-b");
    await act(async () => { answer(); });
    await flush();
    await press(one("studio-handedit-save"));
    expect(writes.map((w) => w.path)).toEqual(["/api/studio/hand-edits", "/api/studio/hand-edits"]);
    expect(stored).toHaveLength(2);
  });

  it("keeps an unsaved edit across a look at the recordings", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await press(one("studio-screen-recordings"));
    await press(one("studio-screen-editor"));
    expect(times().map((c) => c[0])).toEqual(["1. court.MOV"]);
  });

  it("adds a title card and text over a clip, saves them, and refuses text that outlasts its clip", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await press(one("studio-handedit-add-card"));
    await type(one("studio-handedit-card-text"), "Test intro");
    await addClip("rec-a");
    await press(one("studio-handedit-add-text"));
    await type(one("studio-handedit-overlay-text"), "Hello");
    await type(one("studio-handedit-overlay-end"), "2:00");
    await press(one("studio-handedit-save"));
    expect(one("studio-handedit-refusal").textContent).toContain("text 1: it ends at 2:00, after the clip does");
    expect(writes).toHaveLength(0);

    await type(one("studio-handedit-overlay-end"), "0:04");
    await type(one("studio-handedit-overlay-position"), "top");
    await press(one("studio-handedit-save"));
    expect(writes[0].body.items).toEqual([
      { type: "title_card", text: "Test intro", seconds: 3 },
      { type: "clip", source_id: "rec-a", in_s: 0, out_s: 90, overlays: [{ text: "Hello", start_s: 0, end_s: 4, position: "top" }] },
    ]);
    expect(one("studio-handedit-readback").textContent).toContain('"Hello" at the top, 0:00 to 0:04');
    expect(total()).toContain("1:33");

    await press(button("Remove text 1 of clip 2"));
    await press(one("studio-handedit-save"));
    expect(writes[1].body.items[1]).not.toHaveProperty("overlays");
  });

  it("picks a music track and lays b-roll over a clip, refuses b-roll past its clip or its recording, and saves both", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await press(one("studio-handedit-add-broll"));
    // the b-roll picker starts on another recording than the clip's own
    expect(one<HTMLSelectElement>("studio-handedit-broll-source").value).toBe("rec-b");
    await type(one("studio-handedit-broll-in"), "0:44");
    await type(one("studio-handedit-broll-end"), "0:05");
    await press(one("studio-handedit-save"));
    expect(one("studio-handedit-refusal").textContent).toContain("b-roll 1: it would play to 0:49 of its recording, which is only 0:45.9 long");
    await type(one("studio-handedit-broll-in"), "0:10");
    await type(one("studio-handedit-broll-end"), "3:00");
    await press(one("studio-handedit-save"));
    expect(one("studio-handedit-refusal").textContent).toContain("b-roll 1: it ends at 3:00, after the clip does");
    expect(writes).toHaveLength(0);

    await type(one("studio-handedit-broll-end"), "0:05");
    await type(one("studio-handedit-music"), "inspired");
    await press(one("studio-handedit-save"));
    expect(writes[0].body.items).toEqual([
      { type: "clip", source_id: "rec-a", in_s: 0, out_s: 90, broll: [{ source_id: "rec-b", in_s: 10, start_s: 0, end_s: 5 }] },
      { type: "music", track_id: "inspired" },
    ]);
    expect(one("studio-handedit-readback").textContent).toContain("Music: Inspired");
    // what was saved comes back as the same screen: the track is picked, the timeline holds only the clip
    expect(one<HTMLSelectElement>("studio-handedit-music").value).toBe("inspired");
    expect(all("studio-handedit-clip")).toHaveLength(1);
    expect(all("studio-handedit-broll")).toHaveLength(1);

    await type(one("studio-handedit-music"), "");
    await press(one("studio-handedit-save"));
    expect(writes[1].body.items.some((i: any) => i.type === "music")).toBe(false);
  });

  it("puts a clip on a green screen with a chosen backdrop and strength, and saves it as part of the list", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await press(one("studio-handedit-green"));
    expect(one<HTMLSelectElement>("studio-handedit-backdrop").value).toBe("studio");
    await type(one("studio-handedit-backdrop"), "loop");
    await type(one("studio-handedit-strength"), "0.7");
    await press(one("studio-handedit-save"));
    expect(writes[0].body.items).toEqual([
      { type: "clip", source_id: "rec-a", in_s: 0, out_s: 90, green_screen: { backdrop_id: "loop", strength: 0.7 } },
    ]);
    expect(one("studio-handedit-readback").textContent).toContain("green screen over City loop");
    // what was saved comes back switched on
    expect(one<HTMLInputElement>("studio-handedit-green").checked).toBe(true);
    // switched off, it is not in the list at all
    await press(one("studio-handedit-green"));
    await press(one("studio-handedit-save"));
    expect(writes[1].body.items[0]).not.toHaveProperty("green_screen");
  });

  it("crops a clip and a b-roll stretch from presets, saves it, and shows the same choice after a reload", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await press(one("studio-handedit-add-broll"));
    const [clipCrop, brollCrop] = all<HTMLSelectElement>("studio-handedit-crop");
    expect(clipCrop.value).toBe("whole");
    await type(clipCrop, "speaker");
    await type(all<HTMLSelectElement>("studio-handedit-crop")[1], "page");
    await press(one("studio-handedit-save"));
    const saved = writes[0].body.items[0];
    expect(saved.crop).toEqual({ x: 0.257, y: 0.25, w: 0.583, h: 0.583 });
    expect(saved.broll[0].crop).toEqual({ x: 0, y: 0.138, w: 0.993, h: 0.789 });
    const [afterClip, afterBroll] = all<HTMLSelectElement>("studio-handedit-crop");
    expect(afterClip.value).toBe("speaker");
    expect(afterBroll.value).toBe("page");
    // back to the whole picture: no crop is saved at all
    await type(afterClip, "whole");
    await press(one("studio-handedit-save"));
    expect(writes[1].body.items[0]).not.toHaveProperty("crop");
    expect(brollCrop).toBeTruthy();
  });

  it("names cutaways: an empty label reads Cutaway N across the whole edit, and a typed one saves and reads back", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await addClip("rec-a");
    await press(all("studio-handedit-add-broll")[0]);
    await press(all("studio-handedit-add-broll")[1]);
    const names = () => all("studio-handedit-cutaway-link").map((l) => l.textContent);
    expect(names()).toEqual(["1. at 0:00 · Cutaway 1", "2. at 1:30 · Cutaway 2"]);
    expect(all("studio-handedit-broll-at").map((e) => e.textContent)).toEqual([
      "Cutaway 1: in the video at 0:00", "Cutaway 2: in the video at 1:30"]);
    await type(all("studio-handedit-broll-label")[1], "Strands");
    expect(names()[1]).toBe("2. at 1:30 · Strands");
    await press(one("studio-handedit-save"));
    expect(writes[0].body.items[1].broll[0].label).toBe("Strands");
    expect(writes[0].body.items[0].broll[0]).not.toHaveProperty("label");
    expect(all<HTMLInputElement>("studio-handedit-broll-label")[1].value).toBe("Strands");
    // a click on the list brings that row into view and marks it
    const row = all("studio-handedit-broll")[1];
    const scrolled = vi.fn();
    row.scrollIntoView = scrolled;
    await press(all("studio-handedit-cutaway-link")[1]);
    expect(scrolled).toHaveBeenCalled();
    expect(row.getAttribute("style")).toMatch(/outline/);
  });

  it("shows a proposed name in an empty Label box, keeps it on save, and never replaces one Dane typed", async () => {
    // the middle of what plays: in_s 10 + (4 - 0) / 2 = second 12
    proposals = { "rec-a@12": "Strands", "rec-a@40": "Should Not Show" };
    stored = [{
      id: "e1", name: "With cutaways", formatVersion: 2, updatedAt: "2026-12-10T10:00:00Z",
      items: [{ type: "clip", source_id: "rec-a", in_s: 0, out_s: 60, broll: [
        { source_id: "rec-a", in_s: 10, start_s: 0, end_s: 4 },
        { source_id: "rec-a", in_s: 38, start_s: 5, end_s: 9, label: "My own" },
        { source_id: "rec-a", in_s: 20, start_s: 10, end_s: 14 },
      ] }],
    }];
    try {
      await mount();
      await press(one("studio-handedit-open"));
      const boxes = all<HTMLInputElement>("studio-handedit-broll-label");
      expect(boxes.map((b) => b.value)).toEqual(["Strands", "My own", ""]);
      expect(all("studio-handedit-broll-suggested")).toHaveLength(1);
      expect(all("studio-handedit-cutaway-link")[0].textContent).toContain("Strands");
      await press(one("studio-handedit-save"));
      const items = writes[0].body.items[0].broll;
      expect(items[0].label).toBe("Strands");
      expect(items[1].label).toBe("My own");
      expect(items[2]).not.toHaveProperty("label");
      // typing over a proposal makes it his, and the "suggested" note goes
      await type(all("studio-handedit-broll-label")[0], "Home page");
      expect(all("studio-handedit-broll-suggested")).toHaveLength(0);
    } finally {
      proposals = {};
    }
  });

  it("a suggested name is dropped when the cutaway is pointed at another moment", async () => {
    proposals = { "rec-a@12": "Strands" };
    stored = [{
      id: "e1", name: "With cutaways", formatVersion: 2, updatedAt: "2026-12-10T10:00:00Z",
      items: [{ type: "clip", source_id: "rec-a", in_s: 0, out_s: 60, broll: [
        { source_id: "rec-a", in_s: 10, start_s: 0, end_s: 4 },
      ] }],
    }];
    try {
      await mount();
      await press(one("studio-handedit-open"));
      expect(all<HTMLInputElement>("studio-handedit-broll-label")[0].value).toBe("Strands");
      await type(all("studio-handedit-broll-in")[0], "30");
      expect(all<HTMLInputElement>("studio-handedit-broll-label")[0].value).toBe("");
      expect(all("studio-handedit-broll-suggested")).toHaveLength(0);
    } finally {
      proposals = {};
    }
  });

  it("a label over 80 characters is refused in plain words and nothing is saved", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await press(one("studio-handedit-add-broll"));
    await type(one("studio-handedit-broll-label"), "x".repeat(81));
    expect(container.textContent).toMatch(/its label is 81 characters; the most it can be is 80/);
    expect(handEditList.checkHandEdit({ name: "E", items: [{ type: "clip", source_id: "rec-a", in_s: 0, out_s: 10, broll: [{ source_id: "rec-a", in_s: 0, start_s: 0, end_s: 2, label: "x".repeat(81) }] }] }, { projectId: "p1", recordings: new Map([["rec-a", { projectId: "p1", durationS: 90 }]]) }).ok).toBe(false);
  });

  it("works out when a cutaway shows in the finished video, after a clip and a title card", () => {
    const clip = (inText: string, outText: string, broll: any[] = []) => ({ key: 1, type: "clip" as const, source_id: "rec-a", inText, outText, broll });
    const piece = (key: number, startText: string) => ({ key, source_id: "rec-a", inText: "0:00", startText, endText: "9:00" });
    const plan = cutawayPlan([
      clip("0:10", "0:40", [piece(11, "0:05")]),
      { key: 2, type: "title_card" as const, text: "Hi", secondsText: "3" },
      clip("1:00", "1:20", [piece(12, "0:07"), { ...piece(13, "0:01"), label: " Strands " }]),
    ] as any);
    expect(plan.map((c) => [c.n, c.atS, c.name])).toEqual([[1, 5, "Cutaway 1"], [2, 40, "Cutaway 2"], [3, 34, "Strands"]]);
    expect(cutawayPlan([clip("oops", "0:40", [piece(1, "0:01")]), clip("0:00", "0:10", [piece(2, "0:01")])] as any).map((c) => c.atS)).toEqual([1, null]);
  });

  it("puts one crop on every clip and cutaway from the same recording and on nothing else", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await addClip("rec-a");
    await press(all("studio-handedit-add-broll")[0]); // cutaway of rec-b
    await press(all("studio-handedit-add-broll")[1]); // cutaway of rec-b
    // the second clip's cutaway already has another crop
    const crops = () => all<HTMLSelectElement>("studio-handedit-crop");
    // order: clip1, broll1, clip2, broll2
    await type(crops()[3], "speaker");
    await type(crops()[1], "page");
    await press(all("studio-handedit-crop-all")[1]); // from clip1's cutaway (rec-b)
    expect(one("studio-handedit-crop-applied").textContent).toBe("Applied to 0 clips and 2 cutaways from coach.MOV; 1 had a different crop before.");
    expect(crops().map((c) => c.value)).toEqual(["whole", "page", "whole", "page"]);
    await type(crops()[0], "speaker");
    await press(all("studio-handedit-crop-all")[0]); // from clip1 (rec-a)
    expect(one("studio-handedit-crop-applied").textContent).toContain("Applied to 2 clips and 0 cutaways");
    expect(crops().map((c) => c.value)).toEqual(["speaker", "page", "speaker", "page"]);
    await press(one("studio-handedit-save"));
    const saved = writes[0].body.items;
    expect(saved[1].crop).toEqual({ x: 0.257, y: 0.25, w: 0.583, h: 0.583 });
    expect(saved[1].broll[0].crop).toEqual({ x: 0, y: 0.138, w: 0.993, h: 0.789 });
  });

  it("keeps the b-roll picker on the recording it holds when the search box narrows the list", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await press(one("studio-handedit-add-broll"));
    expect(one<HTMLSelectElement>("studio-handedit-broll-source").value).toBe("rec-b");
    // a search that leaves out the chosen recording must not change what the picker shows
    await type(one("studio-handedit-filter"), "Match day");
    expect(one<HTMLSelectElement>("studio-handedit-broll-source").value).toBe("rec-b");
    expect(one<HTMLButtonElement>("studio-handedit-add-broll").disabled).toBe(false);
    await type(one("studio-handedit-filter"), "nothing matches this");
    expect(one<HTMLSelectElement>("studio-handedit-broll-source").value).toBe("rec-b");
    expect(one<HTMLButtonElement>("studio-handedit-add-broll").disabled).toBe(false);
    // one clip plus music reads as one item
    await type(one("studio-handedit-music"), "inspired");
    await press(one("studio-handedit-save"));
    expect(one("studio-handedit-readback").textContent).toContain("1 item with music");
  });

  it("shows a clip's transcript and a Drive link", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await press(one("studio-handedit-transcript"));
    expect(container.textContent).toContain("Today we talk about serving.");
    expect(container.querySelector('a[href="https://drive.google.com/file/d/a/view"]')).not.toBeNull();
  });

  it("asks for a preview of the saved edit only, and shows where it has got to", async () => {
    const renders: Record<string, any> = { preview: null, export: null };
    api.mockImplementation(async (path: string, options?: RequestInit) => {
      if (!path.endsWith("/renders")) return serve(path, options);
      if (options?.method === "POST") {
        const { kind } = JSON.parse(String(options.body));
        renders[kind] = { status: "requested", requestedAt: "", link: "", message: "" };
      }
      return { ok: true, data: { ...renders } };
    });
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    expect(one("studio-handedit-preview")).toBeUndefined();
    await press(one("studio-handedit-save"));
    await press(one("studio-handedit-preview"));
    expect(one("studio-handedit-preview-status").textContent).toBe("Waiting for the Mac Mini.");
    expect(one<HTMLButtonElement>("studio-handedit-preview").disabled).toBe(true);
    expect(one<HTMLButtonElement>("studio-handedit-export").disabled).toBe(false);

    renders.preview = { status: "ready", requestedAt: "", link: "https://drive.google.com/file/d/p/view", message: "", outOfDate: true };
    renders.export = { status: "failed", requestedAt: "", link: "", message: "not enough room" };
    await press(one("studio-screen-recordings"));
    await press(one("studio-screen-editor"));
    expect(one("studio-handedit-preview-status").textContent).toBe("Preview ready. Out of date: the edit has changed since this was made.");
    expect(one("studio-handedit-export-status").textContent).toBe("Failed: not enough room");
    expect(container.querySelector('a[href="https://drive.google.com/file/d/p/view"]')).not.toBeNull();

    // An unsaved change: neither can be asked for until it is saved.
    await trim(0, "0:01", "0:10");
    expect(one<HTMLButtonElement>("studio-handedit-preview").disabled).toBe(true);
    api.mockImplementation(serve);
  });
});

describe("Send to YouTube (private)", () => {
  const exportWith = (extra: Record<string, any>, youtube: Record<string, any> = {}) => ({
    preview: null,
    export: {
      status: "ready", requestedAt: "", link: "https://drive.google.com/file/d/e/view", message: "",
      youtube: { status: "none", title: "", description: "", tags: [], videoId: "", message: "", ...youtube },
      ...extra,
    },
  });
  const open = async (renders: () => Record<string, any>, sent?: (body: any) => void) => {
    api.mockImplementation(async (path: string, options?: RequestInit) => {
      if (path.endsWith("/youtube")) { sent?.(JSON.parse(String(options?.body))); return { ok: true, data: {} }; }
      if (path.endsWith("/renders")) return { ok: true, data: renders() };
      return serve(path, options);
    });
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await press(one("studio-handedit-save"));
  };
  afterEach(() => api.mockImplementation(serve));

  it("shows no button while the Export is missing, failed, rendering or out of date", async () => {
    for (const export_ of [null, { status: "failed", message: "x" }, { status: "rendering" }, { outOfDate: true }]) {
      const renders: Record<string, any> = export_ === null ? { preview: null, export: null } : exportWith(export_);
      await open(() => renders);
      expect(one("studio-handedit-youtube-open")).toBeUndefined();
      unmount();
    }
  });

  it("refuses an empty title next to the box, then sends title, description and tags", async () => {
    const sent: any[] = [];
    await open(() => exportWith({}), (body) => sent.push(body));
    await press(one("studio-handedit-youtube-open"));
    await press(one("studio-handedit-youtube-send"));
    expect(one("studio-handedit-youtube-title-error").textContent).toContain("title");
    expect(sent).toHaveLength(0);
    await type(one("studio-handedit-youtube-title"), "My video");
    await type(one("studio-handedit-youtube-description"), "About it");
    await type(one("studio-handedit-youtube-tags"), "tennis, serve ,");
    await press(one("studio-handedit-youtube-send"));
    expect(sent).toEqual([{ title: "My video", description: "About it", tags: ["tennis", "serve"] }]);
    expect(container.textContent).not.toMatch(/public\b(?!\))/i);
  });

  it("says where it has got to: waiting, uploading, and the reason it failed", async () => {
    let youtube: Record<string, any> = { status: "requested", title: "T" };
    await open(() => exportWith({}, youtube));
    expect(one("studio-handedit-youtube-status").textContent).toBe("Waiting for the Mac Mini.");
    expect(one<HTMLButtonElement>("studio-handedit-youtube-open").disabled).toBe(true);
    youtube = { status: "uploading", title: "T" };
    await press(one("studio-screen-recordings"));
    await press(one("studio-screen-editor"));
    expect(one("studio-handedit-youtube-status").textContent).toBe("Uploading to YouTube.");
    youtube = { status: "failed", title: "T", message: "wrong channel" };
    await press(one("studio-screen-recordings"));
    await press(one("studio-screen-editor"));
    expect(one("studio-handedit-youtube-status").textContent).toBe("Not uploaded to YouTube: wrong channel");
    expect(one<HTMLButtonElement>("studio-handedit-youtube-open").disabled).toBe(false);
  });

  it("links to the right video in YouTube Studio and makes the boxes read-only", async () => {
    await open(() => exportWith({}, { status: "on_youtube", title: "T", description: "D", tags: ["a", "b"], videoId: "abc123" }));
    expect(one("studio-handedit-youtube-status").textContent).toBe("On YouTube (private).");
    expect(container.querySelector('a[href="https://studio.youtube.com/video/abc123/edit"]')?.textContent).toBe("Open in YouTube Studio");
    expect(one<HTMLInputElement>("studio-handedit-youtube-title").readOnly).toBe(true);
    expect(one<HTMLInputElement>("studio-handedit-youtube-title").value).toBe("T");
    expect(one<HTMLInputElement>("studio-handedit-youtube-tags").value).toBe("a, b");
    expect(one("studio-handedit-youtube-send")).toBeUndefined();
  });
});

describe("Crop by eye: the arithmetic", () => {
  it("says how many times a crop enlarges the picture, and nothing for an uncropped 1080p recording", () => {
    const speaker = { x: 0.257, y: 0.25, w: 0.583, h: 0.583 };
    expect(enlargementFactor(speaker, 1920, 1080)!).toBeCloseTo(1.716, 2);
    expect(enlargementNote(speaker, 1920, 1080)).toBe("Enlarged 1.7x past what was recorded: this will look softer.");
    expect(enlargementNote(undefined, 1920, 1080)).toBe("");
    // a screen recording shown whole shrinks to fit, so no note
    expect(enlargementNote(undefined, 1728, 1118)).toBe("");
  });

  it("says the size is unknown rather than staying quiet when a crop is set", () => {
    const crop = { x: 0, y: 0, w: 0.5, h: 0.5 };
    expect(enlargementFactor(crop, null, null)).toBeNull();
    expect(enlargementNote(crop, null, null)).toContain("not known");
    expect(enlargementNote(undefined, null, null)).toBe("");
  });

  it("turns a box drawn in pixels into fractions kept inside the picture", () => {
    expect(boxToCrop({ left: 100, top: 50, width: 200, height: 100 }, { width: 400, height: 200 })).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
    const out = boxToCrop({ left: 300, top: 150, width: 400, height: 200 }, { width: 400, height: 200 });
    expect(out.x + out.w).toBeLessThanOrEqual(1);
    expect(out.y + out.h).toBeLessThanOrEqual(1);
  });

  it("moves a box without letting it leave the picture, and resizes keeping 16:9 when asked", () => {
    const box = { x: 0.5, y: 0.5, w: 0.4, h: 0.4 };
    expect(moveCrop(box, 0.5, 0.5)).toEqual({ x: 0.6, y: 0.6, w: 0.4, h: 0.4 });
    expect(moveCrop(box, -2, -2)).toMatchObject({ x: 0, y: 0 });
    const locked = resizeCrop({ x: 0, y: 0, w: 0.4, h: 0.4 }, 0.2, 0, 16 / 9, true);
    expect(locked.w).toBe(0.6);
    expect(locked.h).toBeCloseTo(0.6, 4); // 16:9 box in a 16:9 picture: equal fractions
    // in a square picture the same box is 9/16 as tall as wide
    expect(resizeCrop({ x: 0, y: 0, w: 0.4, h: 0.4 }, 0.2, 0, 1, true).h).toBeCloseTo(0.3375, 4);
    const free = resizeCrop({ x: 0, y: 0, w: 0.4, h: 0.4 }, 0.2, 0.1, 16 / 9, false);
    expect(free).toEqual({ x: 0, y: 0, w: 0.6, h: 0.5 });
  });
});

let thumbStatus = 200;
beforeEach(() => {
  thumbStatus = 200;
  (URL as any).createObjectURL = vi.fn(() => "blob:still");
  (URL as any).revokeObjectURL = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => {
    if (thumbStatus === 200) return { ok: true, status: 200, headers: { get: (): string => "image/jpeg" }, blob: async () => new Blob(["x"]) };
    return { ok: false, status: thumbStatus, headers: { get: (): string => "application/json" }, json: async () => ({ ok: false, error: { message: "Drive is not reachable" } }) };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("Crop by eye: the screen", () => {
  it("shows the enlargement note for the speaker preset on a 1080p recording, and the unknown-size note otherwise", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    expect(all("studio-handedit-crop-note")).toHaveLength(0);
    await type(one("studio-handedit-crop"), "speaker");
    expect(one("studio-handedit-crop-note").textContent).toBe("Enlarged 1.7x past what was recorded: this will look softer.");
    await addClip("rec-b");
    await type(all("studio-handedit-crop")[1], "speaker");
    expect(all("studio-handedit-crop-note")[1].textContent).toContain("not known");
  });

  it("says there is no still when the recording has none, and the presets still work", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-b");
    await press(one("studio-handedit-crop-adjust"));
    expect(one("studio-handedit-crop-nostill").textContent).toContain("no picture to draw on");
    expect(all("studio-handedit-crop-box")).toHaveLength(0);
    await type(one("studio-handedit-crop"), "page");
    expect(one<HTMLSelectElement>("studio-handedit-crop").value).toBe("page");
  });

  it("saves the box as the clip's crop when the still loads", async () => {
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await press(one("studio-handedit-crop-adjust"));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { Simulate.load(container.querySelector("img")!, { currentTarget: { naturalWidth: 480, naturalHeight: 270 } } as never); });
    expect(one("studio-handedit-crop-box")).toBeTruthy();
    // drawn as the whole picture, saving means no crop at all
    await press(one("studio-handedit-crop-save"));
    await press(one("studio-handedit-save"));
    expect(writes[0].body.items[0]).not.toHaveProperty("crop");
  });

  it("says the still could not be loaded, and why, when the request fails (not 'not from Drive'), and retries", async () => {
    thumbStatus = 503;
    await mount();
    await press(one("studio-handedit-new"));
    await addClip("rec-a");
    await press(one("studio-handedit-crop-adjust"));
    await act(async () => { await Promise.resolve(); });
    const msg = one("studio-handedit-crop-failed").textContent || "";
    expect(msg).toContain("could not be loaded");
    expect(msg).toContain("Drive is not reachable");
    expect(msg).not.toContain("not from Drive");
    expect(all("studio-handedit-crop-nostill")).toHaveLength(0);
    thumbStatus = 200;
    await press(one("studio-handedit-crop-retry"));
    await act(async () => { await Promise.resolve(); });
    expect(all("studio-handedit-crop-failed")).toHaveLength(0);
    expect(container.querySelector("img")).toBeTruthy();
  });
});
