/**
 * Word cloud module (`word-cloud`, SC-1147) — the rules, ported from
 * WaveCenter's core/siteWordClouds.ts (WC-348), cloud parts only: words with a
 * weight from 1 to 10 that sets each one's size, a Google font from a fixed
 * list, and the cloud's colours, thickness, turned words and spacing.
 *
 * Only a font named in WORD_CLOUD_FONTS and "#rrggbb" colours ever reach a
 * page, so nothing typed can put CSS on it or make it load another address.
 *
 * The drawing is the same on every load and in every view: nothing is random,
 * and every size is a share of the cloud's own width (WORD_CLOUD_WIDTH), so a
 * narrow screen shows the same lines, smaller.
 *
 * Settings are strings (the Builder's rule), so the word list and the colours
 * are each one JSON string. The settings panel, the Builder canvas and the
 * published page all read them through wordCloudSettings(), which never
 * throws and never invents a word.
 */

export const WORD_CLOUD_WORDS_MAX = 100;
export const WORD_CLOUD_WORD_MAX = 40;
export const WORD_CLOUD_WEIGHT_MIN = 1;
export const WORD_CLOUD_WEIGHT_MAX = 10;
export const WORD_CLOUD_COLORS_MAX = 6;
/** The weight a pasted word with none of its own gets. */
export const WORD_CLOUD_WEIGHT_PLAIN = 5;

/** The width, in pixels, the sizes below are measured against: the widest a cloud is drawn. */
export const WORD_CLOUD_WIDTH = 640;
const SIZE_SMALLEST = 18;
const SIZE_LARGEST = 80;

const ALL = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/** The Google fonts a cloud may use, each with the thicknesses it comes in. */
export const WORD_CLOUD_FONTS: readonly { name: string; weights: readonly number[] }[] = [
  { name: "Anton", weights: [400] },
  { name: "Bangers", weights: [400] },
  { name: "Bebas Neue", weights: [400] },
  { name: "Caveat", weights: [400, 500, 600, 700] },
  { name: "Comfortaa", weights: [300, 400, 500, 600, 700] },
  { name: "Dancing Script", weights: [400, 500, 600, 700] },
  { name: "Fredoka", weights: [300, 400, 500, 600, 700] },
  { name: "Inter", weights: ALL },
  { name: "Lato", weights: [100, 300, 400, 700, 900] },
  { name: "Lobster", weights: [400] },
  { name: "Merriweather", weights: [300, 400, 500, 600, 700, 800, 900] },
  { name: "Montserrat", weights: ALL },
  { name: "Open Sans", weights: [300, 400, 500, 600, 700, 800] },
  { name: "Oswald", weights: [200, 300, 400, 500, 600, 700] },
  { name: "Pacifico", weights: [400] },
  { name: "Permanent Marker", weights: [400] },
  { name: "Playfair Display", weights: [400, 500, 600, 700, 800, 900] },
  { name: "Poppins", weights: ALL },
  { name: "Raleway", weights: ALL },
  { name: "Roboto", weights: ALL }
];

const FONT_PLAIN = "Montserrat";
export const WORD_CLOUD_COLORS_PLAIN = ["#214c71", "#c2571a", "#2a7f62"];

export const WORD_CLOUD_ROTATIONS = [
  { key: "none", label: "All words level" },
  { key: "some", label: "Some words turned upright" }
] as const;
export const WORD_CLOUD_SPACINGS = [
  { key: "tight", label: "Tight" },
  { key: "normal", label: "Normal" },
  { key: "loose", label: "Loose" }
] as const;
export const WORD_CLOUD_ARRANGEMENTS = [
  { key: "middle", label: "Heaviest in the middle" },
  { key: "listed", label: "In the order listed" }
] as const;

export type WordCloudRotation = (typeof WORD_CLOUD_ROTATIONS)[number]["key"];
export type WordCloudSpacing = (typeof WORD_CLOUD_SPACINGS)[number]["key"];
export type WordCloudArrangement = (typeof WORD_CLOUD_ARRANGEMENTS)[number]["key"];

export interface WordCloudWord {
  id: string;
  text: string;
  weight: number;
}

export interface WordCloudSettings {
  words: WordCloudWord[];
  font: string;
  /** The words take these "#rrggbb" colours in turn. */
  colors: string[];
  fontWeight: number;
  rotation: WordCloudRotation;
  spacing: WordCloudSpacing;
  arrangement: WordCloudArrangement;
}

const WORD_ID = /^[A-Za-z0-9_-]{1,40}$/;
const COLOR = /^#[0-9a-f]{6}$/i;

const isEntry = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const oneOf = <K extends string>(list: readonly { key: K }[], value: unknown, plain: K): K =>
  list.find((x) => x.key === value)?.key ?? plain;
const fontNamed = (name: unknown) => WORD_CLOUD_FONTS.find((f) => f.name === name);
const tidyWord = (value: unknown) => (typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "");

/** A setting that holds JSON: the parsed value, or null when it is not JSON. */
function fromJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** The thickness the font has that is closest to `wanted` (the heavier of two equally close). */
export function wordCloudFontWeight(font: string, wanted: unknown): number {
  const weights = (fontNamed(font) ?? fontNamed(FONT_PLAIN)!).weights;
  const given = typeof wanted === "string" && wanted.trim() ? Number(wanted) : wanted;
  const n = typeof given === "number" && Number.isFinite(given) ? given : 700;
  return weights.reduce((best, w) => (Math.abs(w - n) <= Math.abs(best - n) ? w : best), weights[0]);
}

function weightOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return WORD_CLOUD_WEIGHT_PLAIN;
  return Math.min(Math.max(Math.round(value), WORD_CLOUD_WEIGHT_MIN), WORD_CLOUD_WEIGHT_MAX);
}

/** A word id unlike any of these. */
export function newWordCloudWordId(words: readonly { id: string }[] = []): string {
  const taken = new Set(words.map((w) => w.id));
  for (;;) {
    const id = `word-${globalThis.crypto.randomUUID().slice(0, 8)}`;
    if (!taken.has(id)) return id;
  }
}

/** The five placeholder words of a new cloud. Fixed ids, so a new cloud is the same every time. */
export const WORD_CLOUD_PLACEHOLDER_WORDS: readonly WordCloudWord[] = [
  { id: "word-1", text: "Community", weight: 10 },
  { id: "word-2", text: "Ideas", weight: 7 },
  { id: "word-3", text: "Together", weight: 5 },
  { id: "word-4", text: "Create", weight: 4 },
  { id: "word-5", text: "Share", weight: 2 }
];

/**
 * Whatever is stored as a cloud's settings, tidied: never throws, never invents
 * a word, and holds every limit however the settings arrived. `asTyped` keeps
 * each word's spaces exactly as typed (the panel's field needs the space between
 * two words); drawing always uses the tidied form.
 */
export function wordCloudSettings(s: Record<string, unknown>, options: { asTyped?: boolean } = {}): WordCloudSettings {
  const taken = new Set<string>();
  let n = 0;
  const list = fromJson(s.words);
  const words = (Array.isArray(list) ? list : [])
    .filter(isEntry)
    .slice(0, WORD_CLOUD_WORDS_MAX)
    .map((w) => {
      let id = typeof w.id === "string" && WORD_ID.test(w.id) && !taken.has(w.id) ? w.id : "";
      while (!id || taken.has(id)) id = `word-${++n}`;
      taken.add(id);
      // The panel stores a weight as a number; a string number is read as one too.
      const weight = typeof w.weight === "string" && w.weight.trim() ? Number(w.weight) : w.weight;
      return { id, text: options.asTyped
          ? (typeof w.text === "string" ? w.text : "").slice(0, WORD_CLOUD_WORD_MAX)
          : tidyWord(w.text).slice(0, WORD_CLOUD_WORD_MAX).trim(), weight: weightOf(weight) };
    });
  const font = fontNamed(s.font)?.name ?? FONT_PLAIN;
  const colorList = fromJson(s.colors);
  const colors = (Array.isArray(colorList) ? colorList : [])
    .filter((c): c is string => typeof c === "string" && COLOR.test(c))
    .map((c) => c.toLowerCase())
    .slice(0, WORD_CLOUD_COLORS_MAX);
  return {
    words,
    font,
    colors: colors.length ? colors : [...WORD_CLOUD_COLORS_PLAIN],
    fontWeight: wordCloudFontWeight(font, s.fontWeight),
    rotation: oneOf(WORD_CLOUD_ROTATIONS, s.rotation, "none"),
    spacing: oneOf(WORD_CLOUD_SPACINGS, s.spacing, "normal"),
    arrangement: oneOf(WORD_CLOUD_ARRANGEMENTS, s.arrangement, "middle")
  };
}

/** The words as the one JSON string the module's `words` setting holds. */
export function serializeWordCloudWords(words: readonly WordCloudWord[]): string {
  return JSON.stringify(words.slice(0, WORD_CLOUD_WORDS_MAX));
}

/** The colours as the one JSON string the module's `colors` setting holds. */
export function serializeWordCloudColors(colors: readonly string[]): string {
  return JSON.stringify(colors.slice(0, WORD_CLOUD_COLORS_MAX));
}

/**
 * Words pasted in bulk, one per line, each optionally followed by a comma and
 * its weight ("Ideas, 7"). Blank lines are skipped. A line that cannot be
 * taken is named, and then none are.
 */
export function parseWordCloudWords(pasted: string): { words: { text: string; weight: number }[] } | { problem: string } {
  const words: { text: string; weight: number }[] = [];
  for (const [i, line] of pasted.split(/\r\n?|\n/).entries()) {
    if (!line.trim()) continue;
    const weighted = /^(.*),\s*(-?\d+(?:\.\d+)?)\s*$/.exec(line);
    const text = tidyWord(weighted ? weighted[1] : line);
    const weight = weighted ? Number(weighted[2]) : WORD_CLOUD_WEIGHT_PLAIN;
    if (!text) return { problem: `Line ${i + 1} has a weight but no word.` };
    if (text.length > WORD_CLOUD_WORD_MAX) {
      return { problem: `Line ${i + 1} is too long: a word can be at most ${WORD_CLOUD_WORD_MAX} characters.` };
    }
    if (!Number.isInteger(weight) || weight < WORD_CLOUD_WEIGHT_MIN || weight > WORD_CLOUD_WEIGHT_MAX) {
      return { problem: `Line ${i + 1}: the weight must be a whole number from ${WORD_CLOUD_WEIGHT_MIN} to ${WORD_CLOUD_WEIGHT_MAX}.` };
    }
    words.push({ text, weight });
  }
  return words.length ? { words } : { problem: "There are no words to add. Type or paste one word per line." };
}

/** A weight's text size in pixels on a cloud WORD_CLOUD_WIDTH wide. */
export function wordCloudSize(weight: number): number {
  const w = Math.min(Math.max(weight, WORD_CLOUD_WEIGHT_MIN), WORD_CLOUD_WEIGHT_MAX);
  const share = (w - WORD_CLOUD_WEIGHT_MIN) / (WORD_CLOUD_WEIGHT_MAX - WORD_CLOUD_WEIGHT_MIN);
  return Math.round(SIZE_SMALLEST + share * (SIZE_LARGEST - SIZE_SMALLEST));
}

export interface WordCloudDrawnWord {
  id: string;
  text: string;
  size: number;
  color: string;
  upright: boolean;
}

/**
 * The words as they are drawn, in drawing order. A word keeps the colour of
 * its place in the list. Blank words are left out. "Heaviest in the middle"
 * starts with the heaviest and adds the next ones after and before it in
 * turn. When words are turned upright, the first heaviest word stays level and
 * every third of the others, as drawn, is turned, whatever their weights.
 */
export function wordCloudLayout(settings: WordCloudSettings): WordCloudDrawnWord[] {
  const listed = settings.words
    .map((w, i) => ({ ...w, color: settings.colors[i % settings.colors.length] }))
    .filter((w) => w.text.trim() !== "");
  const heaviest = Math.max(0, ...listed.map((w) => w.weight));
  const lead = listed.find((w) => w.weight === heaviest);
  let ordered = listed;
  if (settings.arrangement === "middle") {
    ordered = [];
    // sort is stable, so equal weights keep the list's order.
    for (const [i, w] of [...listed].sort((a, b) => b.weight - a.weight).entries()) {
      if (i % 2) ordered.push(w);
      else ordered.unshift(w);
    }
  }
  const turned = new Set(
    settings.rotation === "some" ? ordered.filter((w) => w !== lead).filter((_, i) => i % 3 === 0) : []
  );
  return ordered.map((w) => ({
    id: w.id,
    text: w.text,
    size: wordCloudSize(w.weight),
    color: w.color,
    upright: turned.has(w)
  }));
}

/** Where the chosen font is loaded from: always Google Fonts, always a name from the list. */
export function wordCloudFontUrl(font: string, fontWeight: number): string {
  const name = fontNamed(font)?.name ?? FONT_PLAIN;
  return `https://fonts.googleapis.com/css2?family=${name.replace(/ /g, "+")}:wght@${wordCloudFontWeight(name, fontWeight)}&display=swap`;
}

/** The gap around each word, by spacing. */
export const WORD_CLOUD_SPACING_MARGIN: Record<WordCloudSpacing, string> = {
  tight: "0.05em 0.1em",
  normal: "0.1em 0.22em",
  loose: "0.3em 0.45em"
};

/*
 * "Suggest weights with AI" (SC-1148). The server cuts the AI's answer back to
 * whole weights from 1 to 10 and refuses one that misses a word; these two
 * functions hold the same line on this side, so a bad reply can never change a
 * weight, whatever sent it.
 */

export type WordCloudWeightSuggestion = { ok: true; weights: number[] } | { ok: false; error: string };

const WEIGHTS_REFUSED = "The AI did not answer with one weight for every word, so the weights were left as they were. Try again.";
const WEIGHTS_UNREACHED = "The AI could not be reached, so the weights were left as they were. Try again in a minute.";

/** The weights in an answer: one whole weight from 1 to 10 per word, or a plain refusal that names why. */
export function readWordCloudWeights(answer: unknown, count: number): WordCloudWeightSuggestion {
  if (!Array.isArray(answer) || answer.length !== count || answer.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
    return { ok: false, error: WEIGHTS_REFUSED };
  }
  return { ok: true, weights: (answer as number[]).map(weightOf) };
}

/** Put suggested weights on the words, in order. A list that does not fit changes nothing. */
export function applyWordCloudWeights(words: readonly WordCloudWord[], weights: readonly number[]): WordCloudWord[] {
  if (weights.length !== words.length) return words.slice();
  return words.map((w, i) => ({ ...w, weight: weightOf(weights[i]) }));
}

/** Ask the server for weights for these words. Never throws; a failure says so in plain words. */
export async function requestWordCloudWeights(
  words: readonly string[],
  post: (path: string, init: RequestInit) => Promise<Response>
): Promise<WordCloudWeightSuggestion> {
  try {
    const response = await post("/api/admin/word-cloud-weights", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ words })
    });
    const body = (await response.json().catch(() => ({}))) as { data?: { weights?: unknown }; error?: unknown };
    if (!response.ok) {
      const message = typeof body.error === "string" && body.error.trim() ? body.error : "";
      return { ok: false, error: message || `${WEIGHTS_UNREACHED} (status ${response.status})` };
    }
    return readWordCloudWeights(body.data?.weights, words.length);
  } catch {
    return { ok: false, error: WEIGHTS_UNREACHED };
  }
}

/*
 * Discovery (SC-1149): keywords found in documents and web pages, by counting
 * (no AI, so it costs nothing). Ported from WaveCenter's core/siteWordClouds.ts
 * (WC-363). Reading the files and pages is word-cloud-document-text.ts (in the
 * browser) and lib/wordCloudPageText.js (on the server); what counts as a
 * keyword, how they rank and how ticked ones join the cloud is decided here.
 */
export const WORD_CLOUD_DISCOVERY_DEFAULT = 20;
export const WORD_CLOUD_DISCOVERY_SOURCES_MAX = 10;
export const WORD_CLOUD_ADDRESS_MAX = 2000;

/** Common words that say nothing about a text. Apostrophes are written straight. */
const FILLER = new Set(
  (
    "a about above across after again against ago all almost along already also although always am among an and another any anybody anyone anything are " +
    "aren't around as at away back be became because become becomes been before behind being below beside besides best better between beyond both but by " +
    "came can can't cannot come comes could couldn't did didn't do does doesn't doing don't done down during each either else enough etc even ever every " +
    "everyone everything few first for from further get gets getting give given gives go goes going gone got had hadn't has hasn't have haven't having he " +
    "he'd he'll her here hers herself him himself his how however i i'd i'll i'm i've if in instead into is isn't it it'll its itself just keep kept know " +
    "known last later least less let like likely little made make makes making many may maybe me might mine more moreover most mostly much must mustn't " +
    "my myself near nearly need needs neither never new next no nobody none nor not nothing now of off often oh on once one only onto or other others " +
    "otherwise ought our ours ourselves out over own per perhaps put quite rather really said same say says see seem seemed seeming seems seen several " +
    "shall shan't she she'd she'll should shouldn't show since so some somebody someone something sometimes still such take taken takes than that the " +
    "their theirs them themselves then there therefore these they they'd they'll they're they've thing things this those though through throughout thus " +
    "to together too took toward towards two under unless until up upon us use used uses using very via want wants was wasn't way ways we we'd we'll " +
    "we're we've well went were weren't what whatever when where whereas whether which while who whoever whole whom whose why will with within without " +
    "won't would wouldn't yes yet you you'd you'll you're you've your yours yourself yourselves"
  ).split(" ")
);

const KEYWORD_PHRASE_WORDS = 3;
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const bare = (word: string) => word.replace(/'s$/i, "");
/** A site named without "https://" or "www.", such as "example.org/page". Starts only at the head of a dotted run, so it stays quick. */
const BARE_DOMAIN = /(?<![\p{L}\p{N}.-])(?:[\p{L}\p{N}-]{1,63}\.)+(?:com|org|net|edu|gov|io|co|uk|us|ca|au|de|fr|info|app|dev|ai)(?![\p{L}\p{N}-])(?:\/\S*)?/gu;

/** How many suggestions to show for what was typed in the box: 1 to 100, 20 when it holds no number. */
export function wordCloudKeywordCount(typed: unknown): number {
  const n = typeof typed === "number" ? typed : typeof typed === "string" && typed.trim() ? Number(typed) : NaN;
  if (!Number.isFinite(n)) return WORD_CLOUD_DISCOVERY_DEFAULT;
  return Math.min(Math.max(Math.round(n), 1), WORD_CLOUD_WORDS_MAX);
}

export interface WordCloudKeyword {
  text: string;
  count: number;
}

/**
 * The top `n` keywords of all the texts together, most used first, then in
 * alphabetical order. A keyword is a word, or a phrase of two or three words
 * in a row that appears at least twice; a word or shorter phrase that only
 * ever appears inside a suggested longer one is left to it. Filler words, bare
 * numbers, single letters, web and email addresses and anything too long for
 * a cloud are never suggested. Capitals do not make two words, and a word
 * hyphenated over a line end is one word. A possessive is counted as its word,
 * but keeps its "'s" inside a phrase ("Dane's book").
 */
export function wordCloudKeywords(texts: readonly string[], n: number): WordCloudKeyword[] {
  const found = new Map<string, { words: number; count: number; spellings: Map<string, number> }>();
  const count = (raw: string[]) => {
    const words = [...raw.slice(0, -1), bare(raw[raw.length - 1])];
    const text = words.join(" ");
    if (text.length > WORD_CLOUD_WORD_MAX) return;
    const key = text.toLowerCase();
    let entry = found.get(key);
    if (!entry) found.set(key, (entry = { words: words.length, count: 0, spellings: new Map() }));
    entry.count += 1;
    entry.spellings.set(text, (entry.spellings.get(text) ?? 0) + 1);
  };
  for (const source of texts) {
    // NFKC turns a PDF's joined letters ("ﬁ") back into the letters.
    const plain = source
      .normalize("NFKC")
      .replace(/[­​]/g, "")
      .replace(/’/g, "'")
      .replace(/(?:https?:\/\/|www\.)\S+|[^\s@]{1,64}@[^\s@]{1,255}/gi, " | ")
      .replace(BARE_DOMAIN, " | ")
      // A word split over a line end by a hyphen is put back together.
      .replace(/(\p{L})[-‐][^\S\n]*\n[^\S\n]*(?=\p{Ll})/gu, "$1");
    let run: string[] = [];
    let end = 0;
    for (const match of plain.matchAll(/[\p{L}\p{M}\p{N}]+(?:['-][\p{L}\p{M}\p{N}]+)*/gu)) {
      // A phrase runs on over spaces and one line break, never over punctuation or a paragraph.
      if (!/^[^\S\n]*(?:\n[^\S\n]*)?$/.test(plain.slice(end, match.index))) run = [];
      end = match.index + match[0].length;
      const word = bare(match[0]);
      const key = word.toLowerCase();
      if (word.length < 2 || word.length > WORD_CLOUD_WORD_MAX || !/\p{L}/u.test(word) || FILLER.has(key)) {
        run = [];
        continue;
      }
      run = [...run.slice(1 - KEYWORD_PHRASE_WORDS), match[0]];
      for (let size = 1; size <= run.length; size++) count(run.slice(-size));
    }
  }
  const kept = [...found].filter(([, e]) => e.words === 1 || e.count > 1);
  const inside = new Set<string>();
  for (const [key, e] of kept) {
    const words = key.split(" ");
    for (let size = 1; size < words.length; size++) {
      for (let at = 0; at + size <= words.length; at++) {
        const part = bare(words.slice(at, at + size).join(" "));
        if (found.get(part)?.count === e.count) inside.add(part);
      }
    }
  }
  return kept
    .filter(([key]) => !inside.has(key))
    .sort(([a, x], [b, y]) => y.count - x.count || byText(a, b))
    .slice(0, wordCloudKeywordCount(n))
    .map(([, e]) => ({
      // The most used spelling; of equally used ones the lowercase sorts last, so take that.
      text: [...e.spellings].sort(([a, x], [b, y]) => y - x || byText(b, a))[0][0],
      count: e.count
    }));
}

/** A web address as typed ("example.org" means https://example.org), or why it cannot be a source. The reason never repeats the address: the caller names it first. */
export function wordCloudAddress(typed: string): { url: string } | { problem: string } {
  const text = typed.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text) ? text : `https://${text}`);
  } catch {
    return { problem: "is not a web address" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { problem: "is not an http or https address" };
  if (url.href.length > WORD_CLOUD_ADDRESS_MAX) {
    return { problem: `is too long: an address may be at most ${WORD_CLOUD_ADDRESS_MAX} characters` };
  }
  return { url: url.href };
}

const sameWord = (text: string) => tidyWord(text).normalize("NFKC").replace(/’/g, "'").toLowerCase();

/** Whether the cloud already has this word, ignoring capitals. */
export function wordCloudHasWord(words: readonly { text: string }[], text: string): boolean {
  const wanted = sameWord(text);
  return words.some((w) => sameWord(w.text) === wanted);
}

/**
 * The cloud's words with the ticked keywords added at the end, at the plain
 * weight; the words already there are left as they are and none is added
 * twice. Over the limit, nothing is added.
 */
export function addWordCloudKeywords(words: readonly WordCloudWord[], ticked: readonly string[]): { words: WordCloudWord[] } | { problem: string } {
  const next = [...words];
  for (const keyword of ticked) {
    const text = tidyWord(keyword);
    if (!text || text.length > WORD_CLOUD_WORD_MAX || wordCloudHasWord(next, text)) continue;
    next.push({ id: newWordCloudWordId(next), text, weight: WORD_CLOUD_WEIGHT_PLAIN });
  }
  if (next.length > WORD_CLOUD_WORDS_MAX && next.length > words.length) {
    return { problem: `That would make ${next.length} words, and a cloud holds at most ${WORD_CLOUD_WORDS_MAX}. No words were added.` };
  }
  return { words: next };
}

/** What the server answers for one address: its words, or why it was not read. */
export type WordCloudPageText = { address: string; text: string; partial?: boolean } | { address: string; problem: string };

/** Ask the server to read these web pages. Never throws; a failure says so in plain words. */
export async function requestWordCloudPages(
  addresses: readonly string[],
  post: (path: string, init: RequestInit) => Promise<Response>
): Promise<{ ok: true; pages: WordCloudPageText[] } | { ok: false; error: string }> {
  const unreached = "The web pages could not be read just now. Try again in a minute.";
  try {
    const response = await post("/api/admin/word-cloud-pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ addresses })
    });
    const body = (await response.json().catch(() => ({}))) as { data?: { pages?: unknown }; error?: unknown };
    if (!response.ok) {
      const message = typeof body.error === "string" && body.error.trim() ? body.error : "";
      return { ok: false, error: message || `${unreached} (status ${response.status})` };
    }
    const pages = body.data?.pages;
    if (!Array.isArray(pages) || pages.length !== addresses.length) return { ok: false, error: unreached };
    return { ok: true, pages: pages as WordCloudPageText[] };
  } catch {
    return { ok: false, error: unreached };
  }
}

/*
 * Discovery, web search (SC-1150): the AI searches the web for words related to
 * the ticked words of the cloud (WaveCenter's WC-365). The search itself is on
 * the server (lib/wordCloudRelated.js, through the AI door); these functions
 * hold the same line on this side: only a list of words is ever used, the
 * ones the cloud already has are never offered, and a failure suggests nothing.
 */
export type WordCloudRelated = { ok: true; terms: string[] } | { ok: false; error: string };

/** The longest the whole search may take, in seconds. The server stops at the same time. */
export const WORD_CLOUD_SEARCH_SECONDS = 90;
/** The most searches one click runs, and so the most that is billed. */
export const WORD_CLOUD_SEARCHES_MAX = 3;

const RELATED_REFUSED = "The AI did not answer with a list of words, so nothing was suggested. Try again.";
const RELATED_UNREACHED = "The AI could not be reached, so nothing was suggested. Try again in a minute.";
const RELATED_TOO_SLOW = "The web search took too long, so it was stopped and nothing was suggested. Try again with fewer words.";

/** The related words in an answer: a list of words, tidied and each once, or a plain refusal. */
export function readWordCloudRelated(answer: unknown): WordCloudRelated {
  if (!Array.isArray(answer) || answer.some((t) => typeof t !== "string")) return { ok: false, error: RELATED_REFUSED };
  const terms: { text: string }[] = [];
  for (const raw of answer as string[]) {
    const text = tidyWord(raw);
    if (text && text.length <= WORD_CLOUD_WORD_MAX && !wordCloudHasWord(terms, text)) terms.push({ text });
  }
  return { ok: true, terms: terms.map((t) => t.text) };
}

/** The first `n` related words the cloud does not already have, in the order they came (most related first). */
export function wordCloudNewRelated(terms: readonly string[], words: readonly { text: string }[], n: unknown): string[] {
  return terms.filter((t) => !wordCloudHasWord(words, t)).slice(0, wordCloudKeywordCount(n));
}

/** Ask the server to search the web for words related to these. Never throws; a failure says so in plain words. */
export async function requestWordCloudRelated(
  words: readonly string[],
  count: number,
  post: (path: string, init: RequestInit) => Promise<Response>,
  seconds = WORD_CLOUD_SEARCH_SECONDS + 5
): Promise<WordCloudRelated> {
  const signal = AbortSignal.timeout(seconds * 1000);
  try {
    const response = await post("/api/admin/word-cloud-related", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ words, count }),
      signal
    });
    const body = (await response.json().catch(() => ({}))) as { data?: { terms?: unknown }; error?: unknown };
    if (!response.ok) {
      const message = typeof body.error === "string" && body.error.trim() ? body.error : "";
      return { ok: false, error: message || `${RELATED_UNREACHED} (status ${response.status})` };
    }
    return readWordCloudRelated(body.data?.terms);
  } catch {
    return { ok: false, error: signal.aborted ? RELATED_TOO_SLOW : RELATED_UNREACHED };
  }
}
