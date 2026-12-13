// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// The Rough Cuts view reads its own endpoints; only which view is open matters here.
vi.mock("./rough-cuts-view", () => ({ default: () => <div data-testid="rough-cuts-stub" /> }));

import FootagePanel, {
  PROJECT_SWITCH_EVENT, timestamp, transcriptSentence, noMatchSentence, queryTooShort, queryWords,
  cutSummary, cutsSentence, markWords, spokenDuration,
} from "./footage-panel";

/**
 * Review round 1 of Studio 8/8 (86bbjv68z) found two defects by driving the
 * screen, neither of which showed an error:
 *
 *  1. Switching client left the previous client's footage on screen under the
 *     new client's name — the panel reloaded only when its page was SHOWN, and
 *     a project switch neither shows nor hides it.
 *  2. A preview that failed once said "No preview yet" forever: clicking
 *     Refresh sent zero thumbnail requests. docs/STUDIO.md tells the operator
 *     to wait for Drive and Refresh, so the screen's own button did nothing.
 *
 * Both fixtures below are shaped so that dropping the fix fails loudly: both
 * projects HAVE footage (so "still showing the old list" is distinguishable
 * from "empty"), and the preview fails before it succeeds.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function footage(title: string, ids: string[]) {
  return {
    totalSources: ids.length,
    shownSources: ids.length,
    undated: 0,
    newestAddedAt: "2026-09-10T00:00:00Z",
    stateCounts: { probed: ids.length },
    lanes: [{ lane: "iphone", count: ids.length }],
    truncated: false,
    readLimit: 1000,
    sessions: [{
      id: `session-${title}`,
      title,
      recordedAt: "2026-09-01T15:00:00Z",
      state: "new",
      sources: ids.map((id) => ({
        id,
        lane: "iphone",
        layerRole: "subject",
        durationS: 12,
        width: 1920,
        height: 1080,
        state: "probed",
        date: "2026-09-01T15:00:00Z",
        dateSource: "recorded",
        hasDriveFile: true,
        fileName: `${id}.MOV`,
        driveUrl: `https://drive.google.com/file/d/drv-${id}/view`,
        transcript: { state: "not_yet", reason: "" } as { state: string; reason: string },
      })),
    }],
  };
}

const CATALOG: Record<string, ReturnType<typeof footage>> = {
  proj_fixture: footage("Fixture shoot", ["fx-1", "fx-2"]),
  proj_delray: footage("Delray match", ["dl-1"]),
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let activeProject = "proj_fixture";
let footageReads: string[] = [];
let thumbnailRequests: string[] = [];
let thumbnailsWork = false;
let transcriptReads: string[] = [];
let searchReads: string[] = [];
let searchAnswer: Record<string, unknown> = {};
let cutsReads: string[] = [];
let cutsAnswer: { ok: boolean; data?: unknown; error?: { message: string } } = { ok: true, data: {} };
const TRANSCRIPT = {
  sourceId: "fx-1",
  state: "done",
  language: "en",
  segments: [
    { start: 0, end: 4.2, text: "Hello and welcome." },
    { start: 12.9, end: 18, text: "Today we talk about pricing." },
    { start: 3725.4, end: 3730, text: "That is the whole set." },
  ],
};

async function flush() {
  // A few turns of the microtask queue: api() → setData → Thumbnail effect → fetch → blob.
  for (let i = 0; i < 6; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
}

async function mount() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<FootagePanel />); });
  await flush();
}

function sessionTitles(): string[] {
  return [...(container?.querySelectorAll(".studio-footage-session h3") || [])].map((h) => h.textContent || "");
}

function clickRefresh() {
  const button = [...(container?.querySelectorAll("button") || [])].find((b) => b.textContent === "Refresh");
  if (!button) throw new Error("no Refresh button");
  act(() => { button.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}

beforeEach(() => {
  activeProject = "proj_fixture";
  footageReads = [];
  thumbnailRequests = [];
  thumbnailsWork = false;
  transcriptReads = [];
  searchReads = [];
  searchAnswer = {};
  cutsReads = [];
  cutsAnswer = { ok: true, data: {} };
  (window as unknown as { App: unknown }).App = {
    api: async (path: string) => {
      if (path.startsWith("/api/studio/search")) {
        searchReads.push(path);
        return { ok: true, data: searchAnswer };
      }
      if (path.endsWith("/cuts")) {
        cutsReads.push(path);
        return cutsAnswer;
      }
      if (path.includes("/transcript")) {
        transcriptReads.push(path);
        return { ok: true, data: TRANSCRIPT };
      }
      footageReads.push(`${activeProject} ${path}`);
      return { ok: true, data: CATALOG[activeProject] };
    },
    projectContext: { getSessionProjectId: () => activeProject },
    getSessionToken: () => "tok",
  };
  // A hand-made reply rather than `new Response(blob)`: Node's Response does not
  // read jsdom's Blob the same way on every Node version, and CI (Node 22)
  // never produced an image from it while Node 24 did.
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    thumbnailRequests.push(String(url));
    const type = thumbnailsWork ? "image/jpeg" : "application/json";
    return {
      ok: thumbnailsWork,
      status: thumbnailsWork ? 200 : 404,
      headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? type : null) },
      blob: async () => ({ size: 3, type }),
    };
  }));
  URL.createObjectURL = vi.fn(() => `blob:preview-${Math.random()}`);
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
  delete (window as unknown as { App?: unknown }).App;
});

describe("Footage panel — switching client", () => {
  it("replaces the list with the new client's footage when the project is switched", async () => {
    await mount();
    expect(sessionTitles()).toEqual(["Fixture shoot"]);

    activeProject = "proj_delray";
    await act(async () => { window.dispatchEvent(new CustomEvent(PROJECT_SWITCH_EVENT, { detail: { projectId: "proj_delray" } })); });
    await flush();

    expect(footageReads.at(-1)).toMatch(/^proj_delray /);
    expect(sessionTitles()).toEqual(["Delray match"]);
    expect(container?.textContent).not.toContain("Fixture shoot");
  });

  it("drops a reply for the old client that arrives after the switch", async () => {
    let releaseOld: (() => void) | null = null;
    const app = (window as unknown as { App: { api: (p: string) => Promise<unknown> } }).App;
    const real = app.api;
    app.api = (path: string) => {
      if (activeProject === "proj_fixture" && !releaseOld) {
        const asked = CATALOG.proj_fixture;
        return new Promise((resolve) => { releaseOld = () => resolve({ ok: true, data: asked }); });
      }
      return real(path);
    };
    await mount();
    activeProject = "proj_delray";
    await act(async () => { window.dispatchEvent(new CustomEvent(PROJECT_SWITCH_EVENT)); });
    await flush();
    expect(sessionTitles()).toEqual(["Delray match"]);

    await act(async () => { releaseOld?.(); });
    await flush();
    expect(sessionTitles()).toEqual(["Delray match"]);
  });
});

describe("Footage panel — Refresh retries previews", () => {
  it("asks again for a preview that failed, and shows it once Drive has one", async () => {
    await mount();
    const firstPaint = thumbnailRequests.length;
    expect(firstPaint).toBe(2);
    expect(container?.querySelectorAll("img").length).toBe(0);
    expect(container?.textContent).toContain("No preview yet");

    thumbnailsWork = true;
    clickRefresh();
    await flush();

    expect(thumbnailRequests.length).toBeGreaterThan(firstPaint);
    expect(container?.querySelectorAll("img").length).toBe(2);
    expect(container?.textContent).not.toContain("No preview yet");
  });

  it("does not fetch a preview again once it is on screen", async () => {
    thumbnailsWork = true;
    await mount();
    expect(container?.querySelectorAll("img").length).toBe(2);
    const before = thumbnailRequests.length;

    clickRefresh();
    await flush();

    expect(thumbnailRequests.length).toBe(before);
    expect(container?.querySelectorAll("img").length).toBe(2);
  });
});

describe("Footage panel — watching a recording (86bcdejzy)", () => {
  it("the file name and the preview both open the original in Drive, in a new tab", async () => {
    await mount();
    const links = [...(container?.querySelectorAll("a") || [])].filter((a) => a.getAttribute("href") === "https://drive.google.com/file/d/drv-fx-1/view");
    expect(links.length).toBe(2);
    expect(links.some((a) => a.textContent === "fx-1.MOV")).toBe(true);
    expect(links.some((a) => a.querySelector(".studio-footage-thumb"))).toBe(true);
    for (const a of links) {
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener");
    }
  });

  it("a file with no Drive copy shows its name and why, never a dead link", async () => {
    const row = CATALOG.proj_fixture.sessions[0].sources[0];
    const saved = { ...row };
    Object.assign(row, { hasDriveFile: false, driveUrl: null });
    try {
      await mount();
      const firstRow = container?.querySelector("tbody tr");
      expect(firstRow?.querySelectorAll("a").length).toBe(0);
      expect(firstRow?.textContent).toContain("fx-1.MOV");
      expect(firstRow?.textContent).toContain("not from Drive");
    } finally {
      Object.assign(row, saved);
    }
  });
});

describe("Footage panel — reading what was said (86bcdek0e)", () => {
  function withStates(states: Record<string, { state: string; reason: string }>) {
    const rows = CATALOG.proj_fixture.sessions[0].sources;
    const saved = rows.map((r) => ({ ...r.transcript }));
    rows.forEach((r) => { if (states[r.id]) r.transcript = states[r.id]; });
    return () => rows.forEach((r, i) => { r.transcript = saved[i]; });
  }

  function rowText(id: string): string {
    const rows = [...(container?.querySelectorAll("tbody tr") || [])];
    return rows.find((r) => r.textContent?.includes(`${id}.MOV`))?.textContent || "";
  }

  it("each transcript state says its own sentence; only a finished one has a button", async () => {
    const restore = withStates({
      "fx-1": { state: "failed", reason: "whisper-cli exited 1" },
      "fx-2": { state: "no_audio", reason: "" },
    });
    try {
      await mount();
      expect(rowText("fx-1")).toContain("Transcription failed: whisper-cli exited 1");
      expect(rowText("fx-2")).toContain("No transcript: this file has no sound");
      expect(container?.querySelectorAll('[data-testid="studio-transcript-open"]').length).toBe(0);
    } finally {
      restore();
    }
    expect(transcriptSentence({ state: "done", reason: "" })).toBe("Transcribed");
    expect(transcriptSentence({ state: "plate", reason: "" })).toMatch(/Plates/);
    expect(transcriptSentence({ state: "not_yet", reason: "" })).toBe("Not transcribed yet");
    expect(transcriptSentence({ state: "unknown", reason: "" })).toMatch(/Could not read/);
  });

  it("a finished transcript opens as lines, each starting with its time", async () => {
    const restore = withStates({ "fx-1": { state: "done", reason: "" } });
    try {
      await mount();
      const buttons = [...(container?.querySelectorAll('[data-testid="studio-transcript-open"]') || [])];
      expect(buttons.length).toBe(1);
      act(() => { buttons[0].dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      await flush();

      expect(transcriptReads).toEqual(["/api/studio/sources/fx-1/transcript"]);
      const lines = [...(container?.querySelectorAll('[data-testid="studio-transcript-lines"] li') || [])]
        .map((li) => li.textContent);
      expect(lines).toEqual([
        "0:00Hello and welcome.",
        "0:12Today we talk about pricing.",
        "1:02:05That is the whole set.",
      ]);
      expect(container?.textContent).toContain("Transcript of fx-1.MOV");

      const close = [...(container?.querySelectorAll("button") || [])].find((b) => b.textContent === "Close");
      act(() => { close!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      expect(container?.querySelector('[data-testid="studio-transcript-lines"]')).toBeNull();
    } finally {
      restore();
    }
  });

  it("times are floored, never rounded up past what was said", () => {
    expect(timestamp(59.9)).toBe("0:59");
    expect(timestamp(0)).toBe("0:00");
    expect(timestamp(3600)).toBe("1:00:00");
  });
});

describe("Footage panel — searching what was said (86bcdek0z)", () => {
  function typeAndSearch(text: string) {
    const input = container!.querySelector('[data-testid="studio-search-input"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = container!.querySelector("form.studio-footage-search") as HTMLFormElement;
    act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  }

  it("a query under 2 characters runs no search and says why", async () => {
    await mount();
    typeAndSearch("a");
    await flush();
    expect(searchReads).toEqual([]);
    expect(container?.querySelector('[data-testid="studio-search-note"]')?.textContent)
      .toBe('"a" is too short to search — type at least 2 characters.');
    typeAndSearch("   ");
    await flush();
    expect(searchReads).toEqual([]);
    expect(queryTooShort("")).toBe("Type at least 2 characters to search what you said.");
    expect(queryTooShort("ok")).toBe("");
  });

  it("shows each file, the minute it was said and the line, with the searched words highlighted", async () => {
    searchAnswer = {
      query: "Pricing lessons",
      transcribedCount: 3,
      momentsPerFile: 5,
      truncated: false,
      searchLimit: 50,
      countTruncated: false,
      countError: "",
      results: [{
        sourceId: "fx-1",
        found: true,
        fileName: "IMG_1962.MOV",
        driveUrl: "https://drive.google.com/file/d/drv-fx-1/view",
        sessionTitle: "Fixture shoot",
        date: "2026-09-01T15:00:00Z",
        dateSource: "recorded",
        matchCount: 7,
        moments: [{ start: 754.2, time: "12:34", text: "Now, about the PRICING of lessons." }],
      }],
    };
    await mount();
    typeAndSearch("Pricing lessons");
    await flush();
    expect(searchReads).toEqual(["/api/studio/search?q=Pricing%20lessons"]);
    const results = container!.querySelector('[data-testid="studio-search-results"]')!;
    const link = results.querySelector("a")!;
    expect(link.textContent).toBe("IMG_1962.MOV");
    expect(link.getAttribute("href")).toBe("https://drive.google.com/file/d/drv-fx-1/view");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(results.querySelector(".studio-footage-transcript-time")?.textContent).toBe("12:34");
    expect([...results.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["PRICING", "lessons"]);
    expect(results.textContent).toContain("Now, about the PRICING of lessons.");
    expect(results.textContent).toContain("and 6 more lines in this recording");
    expect(results.textContent).toContain("(of 3 transcribed)");
  });

  it("no results names the query AND how many recordings were searched", async () => {
    searchAnswer = { query: "zebra", transcribedCount: 12, results: [], countError: "" };
    await mount();
    typeAndSearch("zebra");
    await flush();
    expect(container?.querySelector('[data-testid="studio-search-empty"]')?.textContent)
      .toBe('Nothing you said matches "zebra". Searched 12 transcribed recordings.');
  });

  it("no match and nothing-transcribed-yet are different sentences; an unread count never reads as 0", () => {
    expect(noMatchSentence("zebra", 1)).toBe('Nothing you said matches "zebra". Searched 1 transcribed recording.');
    expect(noMatchSentence("zebra", 0)).toBe(
      'Nothing you said matches "zebra" — no recording has been transcribed yet, so there was nothing to search.'
    );
    expect(noMatchSentence("zebra", null, "relation missing")).toBe(
      'Nothing you said matches "zebra". How many recordings have transcripts could not be read: relation missing.'
    );
  });

  it("splits words the way the server does", () => {
    expect(queryWords("  Don't stop—now! ")).toEqual(["don", "t", "stop", "now"]);
  });

  it("a project switch clears the last client's search results", async () => {
    searchAnswer = { query: "zebra", transcribedCount: 2, results: [], countError: "" };
    await mount();
    typeAndSearch("zebra");
    await flush();
    expect(container?.querySelector('[data-testid="studio-search-empty"]')).not.toBeNull();
    activeProject = "proj_delray";
    await act(async () => { window.dispatchEvent(new CustomEvent(PROJECT_SWITCH_EVENT)); });
    await flush();
    expect(container?.querySelector('[data-testid="studio-search-empty"]')).toBeNull();
    expect((container!.querySelector('[data-testid="studio-search-input"]') as HTMLInputElement).value).toBe("");
  });
});

describe("Footage panel — the words Reel Spinner would cut (86bcwaw8e)", () => {
  // "So uh I I think, um, we start. [long pause] The the plan is simple."
  const WORDS = [
    { start: 0.0, end: 0.3, word: "So" },
    { start: 0.4, end: 0.6, word: "uh" },
    { start: 0.7, end: 0.8, word: "I" },
    { start: 0.9, end: 1.0, word: "I" },
    { start: 1.1, end: 1.4, word: "think," },
    { start: 1.5, end: 1.8, word: "um," },
    { start: 1.9, end: 2.1, word: "we" },
    { start: 2.2, end: 2.6, word: "start." },
    { start: 5.0, end: 5.2, word: "The" },
    { start: 5.3, end: 5.5, word: "plan" },
    { start: 5.6, end: 5.8, word: "is" },
    { start: 5.9, end: 6.3, word: "simple." },
  ];
  // Three word marks ("uh", the first "I", "um,") and one pause.
  const MARKS = [
    { start: 0.35, end: 0.65, kind: "filler", keep_s: 0, words: "uh", why: "filler word" },
    { start: 0.65, end: 0.85, kind: "repeat", keep_s: 0, words: "I", why: "said twice" },
    { start: 1.45, end: 1.85, kind: "filler", keep_s: 0, words: "um", why: "filler word" },
    { start: 2.6, end: 5.0, kind: "pause", keep_s: 0.5 },
  ];

  function withDone() {
    const rows = CATALOG.proj_fixture.sessions[0].sources;
    const saved = { ...rows[0].transcript };
    rows[0].transcript = { state: "done", reason: "" };
    return () => { rows[0].transcript = saved; };
  }

  function click(el: Element | null | undefined) {
    if (!el) throw new Error("nothing to click");
    act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  }

  async function openWithCuts() {
    await mount();
    click(container?.querySelector('[data-testid="studio-transcript-open"]'));
    await flush();
    click(container?.querySelector('[data-testid="studio-cuts-mode-cuts"]'));
    await flush();
  }

  it("crosses out exactly the words the marks cover, and marks the pause", async () => {
    cutsAnswer = { ok: true, data: {
      sourceId: "fx-1", state: "done", reason: "", durationS: 1864, cutS: 3.4,
      verbatimWords: WORDS, marks: MARKS,
    } };
    const restore = withDone();
    try {
      await openWithCuts();
      expect(cutsReads).toEqual(["/api/studio/sources/fx-1/cuts"]);
      const struck = [...(container?.querySelectorAll(".studio-footage-cut-word") || [])];
      expect(struck.map((el) => el.textContent)).toEqual(["uh", "I", "um,"]);
      expect(struck.map((el) => el.getAttribute("title"))).toEqual([
        "filler: filler word", "repeated word: said twice", "filler: filler word",
      ]);
      const words = container?.querySelector('[data-testid="studio-cuts-words"]')?.textContent || "";
      expect(words).toContain("⏸ 2.4 s → 0.5 s");
      // The pause sits between "start." and "The", where the silence was.
      expect(words.indexOf("start.")).toBeLessThan(words.indexOf("⏸"));
      expect(words.indexOf("⏸")).toBeLessThan(words.indexOf("The"));
      expect(container?.querySelector('[data-testid="studio-cuts-summary"]')?.textContent)
        .toBe("Would cut 3 s of 31 min 4 s — 2 fillers · 1 repeat · 1 pause shortened");

      // Clean puts the transcript back exactly as it was, with nothing crossed out.
      click(container?.querySelector('[data-testid="studio-cuts-mode-clean"]'));
      await flush();
      expect(container?.querySelectorAll(".studio-footage-cut-word").length).toBe(0);
      expect(container?.querySelectorAll('[data-testid="studio-transcript-lines"] li').length).toBe(3);
    } finally {
      restore();
    }
  });

  it("each empty state has its own sentence", async () => {
    const restore = withDone();
    try {
      for (const [data, sentence] of [
        [{ state: "not_yet", reason: "", marks: [], verbatimWords: [], cutS: 0, durationS: null }, "Not checked for cuts yet"],
        [{ state: "failed", reason: "the model timed out", marks: [], verbatimWords: [], cutS: 0, durationS: null },
          "Finding cuts failed: the model timed out"],
        [{ state: "done", reason: "", marks: [], verbatimWords: WORDS, cutS: 0, durationS: 7 }, "Nothing to cut in this recording"],
      ] as const) {
        cutsAnswer = { ok: true, data: { sourceId: "fx-1", ...data } };
        // eslint-disable-next-line no-await-in-loop
        await openWithCuts();
        expect(container?.querySelector('[data-testid="studio-cuts-empty"]')?.textContent).toBe(sentence);
        expect(container?.querySelectorAll(".studio-footage-cut-word").length).toBe(0);
        act(() => root?.unmount());
        container?.remove();
      }
      cutsAnswer = { ok: false, error: { message: "relation \"video_cut_marks\" does not exist" } };
      await openWithCuts();
      expect(container?.querySelector('[role="alert"]')?.textContent)
        .toBe('Cuts not shown: relation "video_cut_marks" does not exist');
    } finally {
      restore();
    }
  });

  it("the helpers: overlap decides a word, kinds with none are left out", () => {
    // A neighbour the mark only grazes (a rounding error at its edge) stays in.
    expect(markWords([{ start: 0.5, end: 1.5, word: "edge" }], [
      { start: 0, end: 0.55, kind: "filler", keep_s: 0 },
    ])).toEqual([{ type: "word", word: "edge", cut: null, why: "" }]);
    // The recogniser stretches the word before a pause across the silence, and
    // the rules (workers/studio/cutMarks.js trimToSound) end the mark where the
    // sound stopped — so the mark is far shorter than the word and the word's
    // middle lies outside it. It is still that word, and it is still cut.
    expect(markWords([
      { start: 0.0, end: 0.3, word: "right" },
      { start: 0.4, end: 1.6, word: "uh" },
      { start: 1.7, end: 2.0, word: "so" },
    ], [
      { start: 0.4, end: 0.7, kind: "filler", keep_s: 0, why: "filler word" },
      { start: 0.7, end: 1.6, kind: "pause", keep_s: 0.5 },
    ]).filter((p) => p.type === "word" && p.cut).map((p) => (p as { word: string }).word)).toEqual(["uh"]);
    // A repeat or false start can cover several words; every one is cut.
    expect(markWords([
      { start: 0, end: 0.2, word: "we" }, { start: 0.3, end: 0.5, word: "went" },
      { start: 0.6, end: 0.8, word: "we" }, { start: 0.9, end: 1.1, word: "went" },
    ], [{ start: 0, end: 0.5, kind: "repeat", keep_s: 0 }])
      .map((p) => (p.type === "word" ? `${p.word}${p.cut ? "~" : ""}` : "|"))).toEqual(["we~", "went~", "we", "went"]);
    // A pause after the last word still shows.
    expect(markWords([{ start: 0, end: 1, word: "end" }], [
      { start: 1, end: 4, kind: "pause", keep_s: 0.5 },
    ])[1]).toEqual({ type: "pause", from: 3, to: 0.5 });
    expect(spokenDuration(190)).toBe("3 min 10 s");
    expect(spokenDuration(3725)).toBe("1 h 2 min 5 s");
    expect(cutSummary({ cutS: 190, durationS: null, marks: [
      { start: 0, end: 1, kind: "false_start", keep_s: 0 },
      { start: 2, end: 3, kind: "false_start", keep_s: 0 },
    ] }, 1864)).toBe("Would cut 3 min 10 s of 31 min 4 s — 2 false starts");
    expect(cutSummary({ cutS: 0, durationS: null, marks: [] }, null)).toBe("Would cut 0 s");
    // SC-998: retakes are counted, and name the script line they repeat.
    expect(cutSummary({ cutS: 9, durationS: null, marks: [
      { start: 0, end: 1, kind: "retake", keep_s: 0, line: "We are here." },
      { start: 2, end: 3, kind: "retake", keep_s: 0, line: "We are here." },
    ] }, null)).toBe("Would cut 9 s — 2 retakes");
    const shown = markWords([{ start: 0, end: 0.5, word: "we" }, { start: 2, end: 2.5, word: "we" }],
      [{ start: 0, end: 1, kind: "retake", keep_s: 0, line: "We are here." }]);
    expect(shown[0]).toMatchObject({ cut: "retake", why: "We are here." });
    expect(cutsSentence({ state: "done", reason: "", marks: [{ start: 0, end: 1, kind: "filler", keep_s: 0 }] })).toBe("");
  });
});

describe("Footage panel — opens on the view the Reel Spinner menu names (SC-1001)", () => {
  function menuLink(step: string) {
    const link = document.createElement("a");
    link.setAttribute("data-reel-step", step);
    document.body.appendChild(link);
    return link;
  }
  const pressed = (id: string) => container?.querySelector(`[data-testid="${id}"]`)?.getAttribute("aria-pressed");

  it("Cut/Finish/Publish open Rough cuts, and Footage puts it back on Recordings", async () => {
    await mount();
    expect(pressed("studio-screen-roughcuts")).toBe("false");
    const cut = menuLink("roughCuts");
    await act(async () => { cut.click(); });
    expect(pressed("studio-screen-roughcuts")).toBe("true");
    const footageLink = menuLink("recordings");
    await act(async () => { footageLink.click(); });
    expect(pressed("studio-screen-roughcuts")).toBe("false");
    cut.remove();
    footageLink.remove();
  });

  it("a link with no data-reel-step changes nothing", async () => {
    await mount();
    const other = document.createElement("a");
    document.body.appendChild(other);
    await act(async () => { other.click(); });
    expect(pressed("studio-screen-roughcuts")).toBe("false");
    other.remove();
  });
});
