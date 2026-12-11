import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  LIMITS,
  SCRIPT_KEY,
  advance,
  cleanSettings,
  clockText,
  countWords,
  loadScript,
  loadSettings,
  nudge,
  readSeconds,
  readTimeText,
  rescale,
  saveScript,
  saveSettings,
} from "./teleprompter-settings";

/**
 * Teleprompter (SC-982): the two things a reader depends on are arithmetic,
 * so they are tested as arithmetic — the text moves at the words a minute it
 * says, and changing the text size keeps the same line under the reading line.
 */

function memoryStore(refuse = false) {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key: string) => (kept.has(key) ? (kept.get(key) as string) : null),
    setItem: (key: string, value: string) => {
      if (refuse) throw new Error("QuotaExceededError");
      kept.set(key, value);
    },
  };
}

describe("speed is words a minute", () => {
  it("a 280-word script at 140 words a minute takes two minutes", () => {
    expect(readSeconds(280, 140)).toBe(120);
  });

  it("the text travels its whole height in exactly the reading time", () => {
    // 280 words at 140 wpm = 120 s. A 6,000 px tall script therefore moves
    // 50 px every second, whatever size the type is.
    const height = 6000;
    let pos = 0;
    let ended = false;
    let seconds = 0;
    while (!ended && seconds < 1000) {
      const step = advance({ pos, height, words: 280, wpm: 140, dt: 1 });
      pos = step.pos;
      ended = step.ended;
      seconds += 1;
      if (seconds === 1) expect(pos).toBeCloseTo(50, 6);
    }
    expect(seconds).toBe(120);
    expect(pos).toBe(height);
  });

  it("twice the speed covers twice the ground", () => {
    const slow = advance({ pos: 0, height: 6000, words: 280, wpm: 100, dt: 2 }).pos;
    const fast = advance({ pos: 0, height: 6000, words: 280, wpm: 200, dt: 2 }).pos;
    expect(fast).toBeCloseTo(slow * 2, 6);
  });

  it("stops at the end and says so, never past it", () => {
    const step = advance({ pos: 5990, height: 6000, words: 280, wpm: 140, dt: 5 });
    expect(step).toEqual({ pos: 6000, ended: true });
  });

  it("a page that has not been measured moves nothing and does not read as finished", () => {
    expect(advance({ pos: 0, height: 0, words: 280, wpm: 140, dt: 1 })).toEqual({ pos: 0, ended: false });
    expect(advance({ pos: 0, height: 6000, words: 0, wpm: 140, dt: 1 })).toEqual({ pos: 0, ended: false });
  });
});

describe("changing the text size keeps the reader's place", () => {
  it("a third of the way through stays a third of the way through", () => {
    expect(rescale(2000, 6000, 9000)).toBeCloseTo(3000, 6);
    expect(rescale(2000, 6000, 3000)).toBeCloseTo(1000, 6);
  });

  it("the first measurement leaves the position alone", () => {
    expect(rescale(0, 0, 6000)).toBe(0);
  });

  it("never lands outside the text", () => {
    expect(rescale(6000, 6000, 1200)).toBe(1200);
    expect(rescale(500, 0, 200)).toBe(200);
    expect(rescale(500, 6000, 0)).toBe(0);
  });
});

describe("counting words and telling the time", () => {
  it("counts what would be said, not the punctuation standing alone", () => {
    expect(countWords("Hello there — this is Dane.\n\n***\n\nLet's begin.")).toBe(7);
    expect(countWords("   ")).toBe(0);
    expect(countWords("")).toBe(0);
  });

  it("writes a clock and a plain length", () => {
    expect(clockText(0)).toBe("0:00");
    expect(clockText(195)).toBe("3:15");
    expect(clockText(3725)).toBe("1:02:05");
    expect(readTimeText(40)).toBe("about 40 seconds");
    expect(readTimeText(1)).toBe("about 1 second");
    expect(readTimeText(120)).toBe("about 2 min");
    expect(readTimeText(177)).toBe("about 2 min 57 s");
  });
});

describe("settings", () => {
  it("anything unreadable becomes the defaults", () => {
    expect(cleanSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(cleanSettings({ wpm: "fast", fontPx: "", align: "justify", countdownS: 7 })).toEqual(DEFAULT_SETTINGS);
  });

  it("a number outside the limits is pulled back to the nearest one", () => {
    const s = cleanSettings({ wpm: 9999, fontPx: 1, lineHeight: 9, widthPct: 5 });
    expect(s.wpm).toBe(LIMITS.wpm.max);
    expect(s.fontPx).toBe(LIMITS.fontPx.min);
    expect(s.lineHeight).toBe(LIMITS.lineHeight.max);
    expect(s.widthPct).toBe(LIMITS.widthPct.min);
  });

  it("a step up and a step down, stopping at the limits", () => {
    expect(nudge(DEFAULT_SETTINGS, "wpm", 1).wpm).toBe(145);
    expect(nudge(DEFAULT_SETTINGS, "fontPx", -1).fontPx).toBe(52);
    expect(nudge({ ...DEFAULT_SETTINGS, wpm: LIMITS.wpm.max }, "wpm", 1).wpm).toBe(LIMITS.wpm.max);
    // 1.1 + 0.1 must read 1.2, not 1.2000000000000002.
    expect(nudge({ ...DEFAULT_SETTINGS, lineHeight: 1.1 }, "lineHeight", 1).lineHeight).toBe(1.2);
  });
});

describe("what this browser remembers", () => {
  it("brings back the script and the settings that were saved", () => {
    const store = memoryStore();
    expect(saveScript({ title: "Intro", text: "Hello there." }, store)).toBe(true);
    expect(saveSettings({ ...DEFAULT_SETTINGS, wpm: 180, mirror: true }, store)).toBe(true);
    expect(loadScript(store)).toEqual({ title: "Intro", text: "Hello there." });
    expect(loadSettings(store)).toEqual({ ...DEFAULT_SETTINGS, wpm: 180, mirror: true });
  });

  it("says so when the browser refused to keep it", () => {
    expect(saveScript({ title: "", text: "x" }, memoryStore(true))).toBe(false);
    expect(saveScript({ title: "", text: "x" }, null)).toBe(false);
  });

  it("a damaged saved copy reads as nothing saved, not as a crash", () => {
    const store = memoryStore();
    store.kept.set(SCRIPT_KEY, "{not json");
    expect(loadScript(store)).toEqual({ title: "", text: "" });
    expect(loadSettings(store)).toEqual(DEFAULT_SETTINGS);
  });
});
