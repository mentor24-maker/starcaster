import { describe, expect, it } from "vitest";
import {
  WORD_CLOUD_PLACEHOLDER_WORDS,
  WORD_CLOUD_WORDS_MAX,
  applyWordCloudWeights,
  parseWordCloudWords,
  readWordCloudWeights,
  requestWordCloudWeights,
  wordCloudFontUrl,
  wordCloudFontWeight,
  wordCloudLayout,
  wordCloudSettings,
  wordCloudSize,
  type WordCloudSettings
} from "./word-cloud";
import { createEmptyModule, normalizeModuleType } from "./builder-template";

const settings = (change: Partial<WordCloudSettings> = {}): WordCloudSettings => ({
  ...wordCloudSettings({}),
  words: [1, 3, 5, 8, 10].map((weight) => ({ id: `w${weight}`, text: `word${weight}`, weight })),
  ...change
});

describe("word cloud rules (ported from WaveCenter)", () => {
  it("a new word cloud starts with the five placeholder words and is registered", () => {
    const made = createEmptyModule("word-cloud");
    expect(made.type).toBe("word-cloud");
    expect(normalizeModuleType("word-cloud")).toBe("word-cloud");
    const cloud = wordCloudSettings(made.settings);
    expect(cloud.words.map((w) => w.text)).toEqual(["Community", "Ideas", "Together", "Create", "Share"]);
    expect(new Set(cloud.words.map((w) => w.weight)).size).toBeGreaterThan(2);
    expect(WORD_CLOUD_PLACEHOLDER_WORDS).toHaveLength(5);
  });

  it("stored settings are tidied, never trusted", () => {
    const t = wordCloudSettings({
      words: JSON.stringify([{ id: "a", text: " two   words ", weight: 99 }, { id: "a", text: "b" }]),
      font: 'x"); }',
      colors: JSON.stringify(["url(x)"]),
      fontWeight: "123"
    });
    expect(t.words.map((w) => [w.text, w.weight])).toEqual([["two words", 10], ["b", 5]]);
    expect(t.words[0].id).not.toBe(t.words[1].id);
    expect(t.font).toBe("Montserrat");
    expect(t.colors[0]).toMatch(/^#[0-9a-f]{6}$/);
    expect(t.fontWeight).toBe(100);
    expect(wordCloudSettings({}).words).toEqual([]);
    expect(wordCloudSettings({ words: "not json" }).words).toEqual([]);
  });

  it("holds the limits however the settings arrive", () => {
    const many = Array.from({ length: 150 }, (_, i) => ({ id: `w${i}`, text: "x".repeat(60), weight: 0 }));
    const t = wordCloudSettings({ words: JSON.stringify(many), colors: JSON.stringify(Array(9).fill("#ABCDEF")) });
    expect(t.words).toHaveLength(WORD_CLOUD_WORDS_MAX);
    expect(t.words[0].text).toHaveLength(40);
    expect(t.words[0].weight).toBe(1);
    expect(t.colors).toHaveLength(6);
    expect(t.colors[0]).toBe("#abcdef");
  });

  it("a heavier word is drawn larger", () => {
    const sizes = [1, 3, 5, 8, 10].map(wordCloudSize);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    expect(new Set(sizes).size).toBe(5);
  });

  it("the layout is the same every time, heaviest in the middle or as listed", () => {
    const s = settings({ rotation: "some" });
    expect(wordCloudLayout(s)).toEqual(wordCloudLayout(s));
    expect(wordCloudLayout(s).map((w) => w.id)).toEqual(["w1", "w5", "w10", "w8", "w3"]);
    expect(wordCloudLayout(settings({ arrangement: "listed" })).map((w) => w.id)).toEqual(["w1", "w3", "w5", "w8", "w10"]);
    expect(wordCloudLayout(s).some((w) => w.upright)).toBe(true);
    expect(wordCloudLayout(s).find((w) => w.id === "w10")!.upright).toBe(false);
    expect(wordCloudLayout(settings()).every((w) => !w.upright)).toBe(true);
  });

  it("words of one weight are still turned, the first one staying level", () => {
    for (const count of [2, 3, 5]) {
      for (const arrangement of ["middle", "listed"] as const) {
        const words = Array.from({ length: count }, (_, i) => ({ id: `w${i}`, text: `word${i}`, weight: 5 }));
        const drawn = wordCloudLayout(settings({ words, arrangement, rotation: "some" }));
        expect(drawn.some((w) => w.upright)).toBe(true);
        expect(drawn.find((w) => w.id === "w0")!.upright).toBe(false);
      }
    }
  });

  it("a blank word does not shift the colours of the words after it", () => {
    const words = ["a", "", "c"].map((text, i) => ({ id: `w${i}`, text, weight: 5 }));
    const drawn = wordCloudLayout(settings({ words, colors: ["#000001", "#000002", "#000003"], arrangement: "listed" }));
    expect(drawn.map((w) => w.color)).toEqual(["#000001", "#000003"]);
  });

  it("pasted words are one per line with an optional weight", () => {
    expect(parseWordCloudWords("Ideas, 7\r\n\nShare\nsalt, pepper\n")).toEqual({
      words: [{ text: "Ideas", weight: 7 }, { text: "Share", weight: 5 }, { text: "salt, pepper", weight: 5 }]
    });
    expect((parseWordCloudWords("a\nb, 0") as { problem: string }).problem).toMatch(/Line 2/);
    expect((parseWordCloudWords("  \n") as { problem: string }).problem).toMatch(/no words/);
  });

  it("only a listed font is ever loaded, in a thickness it has", () => {
    expect(wordCloudFontWeight("Lobster", 700)).toBe(400);
    expect(wordCloudFontUrl("Playfair Display", 700)).toBe(
      "https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700&display=swap"
    );
    expect(wordCloudFontUrl("evil&x=1", 700)).toMatch(/family=Montserrat:/);
  });
});

describe("Suggest weights with AI (SC-1148)", () => {
  const words = [1, 2, 3].map((n) => ({ id: `w${n}`, text: `w${n}`, weight: 5 }));
  const answering = (status: number, body: unknown) => async () =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("cuts every weight back to a whole number from 1 to 10", () => {
    const read = readWordCloudWeights([0, 99, 4.6], 3);
    expect(read).toEqual({ ok: true, weights: [1, 10, 5] });
  });

  it("refuses an answer that misses a word or is not numbers, changing nothing", () => {
    for (const bad of [[5, 5], [5, "x", 5], [5, null, 5], "no", null, { weights: [5, 5, 5] }]) {
      const read = readWordCloudWeights(bad, 3);
      expect(read.ok).toBe(false);
    }
    expect(applyWordCloudWeights(words, [9, 9])).toEqual(words);
  });

  it("puts the weights on the words in order", () => {
    expect(applyWordCloudWeights(words, [2, 8, 10]).map((w) => w.weight)).toEqual([2, 8, 10]);
  });

  it("reads the server's answer, and says so in plain words when the call fails", async () => {
    const ok = await requestWordCloudWeights(["a", "b", "c"], answering(200, { ok: true, data: { weights: [3, 4, 5] } }));
    expect(ok).toEqual({ ok: true, weights: [3, 4, 5] });
    const partial = await requestWordCloudWeights(["a", "b", "c"], answering(200, { ok: true, data: { weights: [3, 4] } }));
    expect(partial.ok).toBe(false);
    const refused = await requestWordCloudWeights(["a"], answering(502, { error: "The AI said no." }));
    expect(refused).toEqual({ ok: false, error: "The AI said no." });
    const down = await requestWordCloudWeights(["a"], async () => {
      throw new Error("offline");
    });
    expect(down.ok).toBe(false);
    expect((down as { error: string }).error).toMatch(/left as they were/);
  });
});
