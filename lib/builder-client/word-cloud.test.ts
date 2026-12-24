import { describe, expect, it } from "vitest";
import {
  WORD_CLOUD_PLACEHOLDER_WORDS,
  WORD_CLOUD_WORDS_MAX,
  WORD_CLOUD_WORD_MAX,
  addWordCloudKeywords,
  applyWordCloudWeights,
  parseWordCloudWords,
  readWordCloudWeights,
  requestWordCloudWeights,
  requestWordCloudPages,
  requestWordCloudRelated,
  readWordCloudRelated,
  wordCloudNewRelated,
  wordCloudAddress,
  wordCloudFontUrl,
  wordCloudFontWeight,
  wordCloudHasWord,
  wordCloudKeywordCount,
  wordCloudKeywords,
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

describe("word cloud Discovery rules (ported from WaveCenter, WC-363)", () => {
  const found = (texts: string[], n = 20) => wordCloudKeywords(texts, n).map((k) => [k.text, k.count]);

  it("keywords are counted over all the sources and ranked, the same way every time", () => {
    const texts = ["ocean. Reef! Ocean?", "ocean, reef, tide"];
    expect(found(texts)).toEqual([["ocean", 3], ["reef", 2], ["tide", 1]]);
    expect(found([...texts].reverse())).toEqual(found(texts));
    expect(found(["zebra, apple"])).toEqual([["apple", 1], ["zebra", 1]]);
    expect(found(texts, 2)).toEqual([["ocean", 3], ["reef", 2]]);
  });

  it("filler, numbers, single letters, addresses and over-long words are never suggested", () => {
    const long = "x".repeat(WORD_CLOUD_WORD_MAX + 1);
    const text = `The and of it's don\u2019t we\u2019re 2024 1,000 3.5 q ${long} https://example.org/path me@example.org www.example.org`;
    expect(found([text])).toEqual([]);
    expect(found([""])).toEqual([]);
  });

  it("capitals do not make two words, and the commonest spelling is shown", () => {
    expect(found(["Reef. REEF. Reef. reef."])).toEqual([["Reef", 4]]);
    expect(found(["Dane's, Dane"])).toEqual([["Dane", 2]]);
  });

  it("a phrase used twice stands for the words only ever seen inside it", () => {
    expect(found(["Coral reef. Coral reef. Reef."])).toEqual([["reef", 3], ["Coral reef", 2]]);
    expect(found(["coral, reef. coral. reef."])).toEqual([["coral", 2], ["reef", 2]]);
    expect(found(["coral\n\nreef\n\ncoral\n\nreef"])).toEqual([["coral", 2], ["reef", 2]]);
    expect(found(["great barrier\nreef. great barrier reef."])).toEqual([["great barrier reef", 2]]);
    const long = "extraordinarily complicated administration";
    expect(found([`${long}. ${long}.`]).every(([text]) => String(text).length <= WORD_CLOUD_WORD_MAX)).toBe(true);
  });

  it("how many: 1 to 100, 20 when the box holds no number", () => {
    expect(["", "x", "0", "7", 500, 2.6].map(wordCloudKeywordCount)).toEqual([20, 20, 1, 7, 100, 3]);
  });

  it("ticked keywords join at weight 5, never twice, and never past 100", () => {
    const words = [{ id: "a", text: "Reef", weight: 9 }];
    const added = addWordCloudKeywords(words, ["reef", "tide", "Tide"]);
    expect("words" in added && added.words.map((w) => [w.text, w.weight])).toEqual([["Reef", 9], ["tide", 5]]);
    expect(wordCloudHasWord(words, "REEF")).toBe(true);
    expect(wordCloudHasWord(words, "tide")).toBe(false);
    const nearly = Array.from({ length: WORD_CLOUD_WORDS_MAX - 1 }, (_, i) => ({ id: `w${i}`, text: `word${i}`, weight: 1 }));
    expect("words" in addWordCloudKeywords(nearly, ["one"])).toBe(true);
    const over = addWordCloudKeywords(nearly, ["one", "two"]);
    expect("problem" in over && over.problem).toMatch(/at most 100.*No words were added/);
  });

  it("a web address is http or https; a bare one is taken as https", () => {
    expect(wordCloudAddress(" example.org/a ")).toEqual({ url: "https://example.org/a" });
    expect(wordCloudAddress("http://localhost")).toEqual({ url: "http://localhost/" });
    expect(wordCloudAddress("localhost:3000")).toEqual({ url: "https://localhost:3000/" });
    for (const bad of ["ftp://example.org", "javascript:alert(1)", "http://", "two words"]) expect(wordCloudAddress(bad)).toHaveProperty("problem");
    expect(wordCloudAddress(`https://example.org/${"a".repeat(2100)}`)).toEqual({ problem: expect.stringMatching(/too long/) });
  });

  it("a very long run of spaces does not stall the counting", () => {
    const at = Date.now();
    expect(found([`reef${" ".repeat(200_000)}. reef`])[0][1]).toBe(2);
    expect(Date.now() - at).toBeLessThan(2000);
  });

  it("a word hyphenated over a line end is one word", () => {
    expect(found(["commu-\nnity. commu\u2010 \r\n nity. community"])).toEqual([["community", 3]]);
    // Before a capital the hyphen is left alone: two names, not "JeanPaul".
    expect(found(["Jean-\nPaul"]).map(([t]) => t)).toEqual(["Jean", "Paul"]);
  });

  it("a site named without https or www is not suggested, and a long dotted run does not stall", () => {
    expect(found(["example.org, sub.example.co.uk/path"])).toEqual([]);
    expect(found(["reef.Coral"]).map(([t]) => t)).toEqual(["Coral", "reef"]);
    const at = Date.now();
    wordCloudKeywords(["a.".repeat(100_000)], 5);
    expect(Date.now() - at).toBeLessThan(2000);
  });

  it("a possessive keeps its 's inside a phrase", () => {
    expect(found(["Dane's book. Dane's book."])).toEqual([["Dane's book", 2]]);
    expect(found(["Dane's book. Dane's book. Dane."])).toEqual([["Dane", 3], ["Dane's book", 2]]);
  });

  describe("asking the server to read web pages", () => {
    const answering = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
    it("returns one answer per address, in order", async () => {
      const pages = [{ address: "https://a.org/", text: "hello" }, { address: "https://b.org/", problem: "could not be found" }];
      expect(await requestWordCloudPages(["https://a.org/", "https://b.org/"], answering(200, { ok: true, data: { pages } }))).toEqual({ ok: true, pages });
    });
    it("says why when the server refuses, and when it cannot be reached", async () => {
      expect(await requestWordCloudPages(["https://a.org/"], answering(401, { error: "Sign in." }))).toEqual({ ok: false, error: "Sign in." });
      const down = await requestWordCloudPages(["https://a.org/"], async () => { throw new Error("offline"); });
      expect(down.ok).toBe(false);
    });
    it("refuses an answer that does not cover every address", async () => {
      const r = await requestWordCloudPages(["https://a.org/", "https://b.org/"], answering(200, { data: { pages: [] } }));
      expect(r.ok).toBe(false);
    });
  });

  describe("related words from a web search (SC-1150)", () => {
    const answering = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
    it("reads only a list of words, tidied and each once", () => {
      expect(readWordCloudRelated([" junior  tennis", "Junior Tennis", "serve", ""])).toEqual({ ok: true, terms: ["junior tennis", "serve"] });
      for (const bad of [undefined, "tennis", [1], { a: 1 }]) expect(readWordCloudRelated(bad).ok).toBe(false);
    });
    it("offers the first N words the cloud lacks, most related first", () => {
      const have = [{ text: "tennis" }];
      expect(wordCloudNewRelated(["Tennis", "a", "b", "c"], have, 2)).toEqual(["a", "b"]);
    });
    it("sends only the ticked words and the count, and returns the list", async () => {
      let sent: unknown;
      const post = async (_p: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return new Response(JSON.stringify({ data: { terms: ["x"] } })); };
      expect(await requestWordCloudRelated(["tennis"], 5, post)).toEqual({ ok: true, terms: ["x"] });
      expect(sent).toEqual({ words: ["tennis"], count: 5 });
    });
    it("says why when refused, and suggests nothing when it cannot be reached or runs too long", async () => {
      expect(await requestWordCloudRelated(["a"], 5, answering(502, { error: "The web search did not work, so no words were suggested." }))).toEqual({ ok: false, error: "The web search did not work, so no words were suggested." });
      const down = await requestWordCloudRelated(["a"], 5, async () => { throw new Error("offline"); });
      expect(down.ok).toBe(false);
      const slow = await requestWordCloudRelated(["a"], 5, (_p, init) => new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")))), 0.01);
      expect(slow).toMatchObject({ ok: false });
      expect((slow as { error: string }).error).toMatch(/took too long/);
    });
  });
});
