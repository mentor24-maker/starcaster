/**
 * Teleprompter — the numbers behind the screen (SC-982): what can be set, the
 * arithmetic that turns "words a minute" into movement, and what this browser
 * remembers. Pure on purpose: nothing here touches the page, so the two facts
 * a reader depends on — the text moves at the speed it says, and changing the
 * text size keeps the same line under the reading line — are tested as sums
 * (teleprompter-settings.test.ts) rather than inferred from a screen.
 *
 * SPEED IS WORDS A MINUTE, NOT PIXELS. A pixel speed means something different
 * at every text size, so making the text bigger would quietly make the read
 * faster and the "time to read" wrong. Words a minute is what a speaker
 * actually knows about themselves, and it is the same script length whatever
 * the type looks like: the whole script takes words ÷ wpm minutes, so the
 * text travels its own full height in exactly that long.
 *
 * WHAT THIS BROWSER REMEMBERS, AND WHAT THE PROJECT KEEPS (SC-984). The
 * settings stay here: speed, size and mirror belong to the device and the rig
 * in front of it. The script in the box is also kept here as a DRAFT, so a
 * reload or a dead network never loses what he is reading from. The project's
 * own library of saved scripts is teleprompter-library.ts; this file only
 * remembers which saved script the box was last opened from (`loadOpenId`) and
 * whether the one-time "save the script in this browser?" offer was answered
 * (`loadOffered`). Tying a script to its recording is the next slice
 * (docs/STUDIO.md, "Teleprompter").
 */

export type TeleprompterSettings = {
  /** Reading speed, words a minute. */
  wpm: number;
  /** Text size in pixels. */
  fontPx: number;
  /** Line spacing, as a multiple of the text size. */
  lineHeight: number;
  /** How much of the screen's width the text column takes, in percent. */
  widthPct: number;
  align: 'left' | 'center';
  /** Left-to-right flip, for a glass (beam-splitter) teleprompter rig. */
  mirror: boolean;
  /** Top-to-bottom flip, for a rig whose screen lies upside down. */
  flip: boolean;
  /** The thin line marking where to read. */
  guide: boolean;
  /** Seconds counted down before the text starts moving from the top. */
  countdownS: number;
};

export type TeleprompterScript = { title: string; text: string };

type Limit = { min: number; max: number; step: number; fallback: number };

export const LIMITS: Record<'wpm' | 'fontPx' | 'lineHeight' | 'widthPct', Limit> = {
  wpm: { min: 60, max: 300, step: 5, fallback: 140 },
  fontPx: { min: 24, max: 160, step: 4, fallback: 56 },
  lineHeight: { min: 1.1, max: 2.2, step: 0.1, fallback: 1.4 },
  widthPct: { min: 40, max: 100, step: 5, fallback: 80 },
};

export const COUNTDOWNS = [0, 3, 5, 10];

/** Where the reading line sits, as a share of the screen's height from the top. */
export const GUIDE_FRACTION = 1 / 3;

export const DEFAULT_SETTINGS: TeleprompterSettings = {
  wpm: LIMITS.wpm.fallback,
  fontPx: LIMITS.fontPx.fallback,
  lineHeight: LIMITS.lineHeight.fallback,
  widthPct: LIMITS.widthPct.fallback,
  align: 'left',
  mirror: false,
  flip: false,
  guide: true,
  countdownS: 3,
};

export const SETTINGS_KEY = 'starcaster.teleprompter.settings.v1';
export const SCRIPT_KEY = 'starcaster.teleprompter.script.v1';
export const OPEN_ID_KEY = 'starcaster.teleprompter.open.v1';
export const OFFERED_KEY = 'starcaster.teleprompter.offered.v1';

function tidyNumber(value: number): number {
  // 1.1 + 0.1 is 1.2000000000000002 in a computer; one decimal place is all any
  // of these settings carries.
  return Math.round(value * 10) / 10;
}

function clampTo(value: unknown, limit: Limit): number {
  const n = typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
  if (!Number.isFinite(n)) return limit.fallback;
  return tidyNumber(Math.min(limit.max, Math.max(limit.min, n)));
}

/** Whatever was stored or typed, made into settings the screen can use. */
export function cleanSettings(raw: unknown): TeleprompterSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const countdown = Number(r.countdownS);
  return {
    wpm: clampTo(r.wpm, LIMITS.wpm),
    fontPx: clampTo(r.fontPx, LIMITS.fontPx),
    lineHeight: clampTo(r.lineHeight, LIMITS.lineHeight),
    widthPct: clampTo(r.widthPct, LIMITS.widthPct),
    align: r.align === 'center' ? 'center' : 'left',
    mirror: r.mirror === true,
    flip: r.flip === true,
    guide: r.guide !== false,
    countdownS: COUNTDOWNS.includes(countdown) ? countdown : DEFAULT_SETTINGS.countdownS,
  };
}

/** One press of a − or + button: a step down or up, stopping at the limits. */
export function nudge(
  settings: TeleprompterSettings,
  key: keyof typeof LIMITS,
  direction: 1 | -1,
): TeleprompterSettings {
  const limit = LIMITS[key];
  return { ...settings, [key]: clampTo(settings[key] + direction * limit.step, limit) };
}

/**
 * Words a person would say. A dash or a row of asterisks standing alone is not
 * one, so a script full of "—" does not read as longer than it is.
 */
export function countWords(text: string): number {
  return String(text || '')
    .split(/\s+/)
    .filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

export function readSeconds(words: number, wpm: number): number {
  if (!(words > 0) || !(wpm > 0)) return 0;
  return (words / wpm) * 60;
}

/** 195 → "3:15"; an hour or more → "1:02:05". */
export function clockText(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** 177 → "about 2 min 57 s"; 40 → "about 40 seconds". */
export function readTimeText(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  if (total < 60) return `about ${total} second${total === 1 ? '' : 's'}`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return s ? `about ${m} min ${s} s` : `about ${m} min`;
}

/**
 * Move the text on by `dt` seconds of reading. `height` is the text's own
 * height in pixels: it starts with its first line on the reading line (pos 0)
 * and is finished when its last line has passed it (pos = height).
 *
 * A height, word count or speed that is not a positive number moves nothing
 * and ends nothing — an unmeasured page must not read as "finished".
 */
export function advance(input: { pos: number; height: number; words: number; wpm: number; dt: number }): {
  pos: number;
  ended: boolean;
} {
  const { pos, height, words, wpm, dt } = input;
  const total = readSeconds(words, wpm);
  if (!(height > 0) || !(total > 0) || !(dt > 0)) return { pos, ended: false };
  const next = pos + (height / total) * dt;
  if (next >= height) return { pos: height, ended: true };
  return { pos: next, ended: false };
}

/**
 * The text just changed height (bigger type, a narrower column, a turned
 * screen). Keep the reader on the same line: the same SHARE of the way through.
 */
export function rescale(pos: number, oldHeight: number, newHeight: number): number {
  const ceiling = newHeight > 0 ? newHeight : 0;
  if (!(oldHeight > 0)) return Math.min(Math.max(pos, 0), ceiling);
  return Math.min(Math.max((pos / oldHeight) * ceiling, 0), ceiling);
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function browserStore(): Store | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    // Safari in private mode, or storage switched off: nothing is remembered,
    // and saveScript says so by returning false.
    return null;
  }
}

function read(key: string, store: Store | null): unknown {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown, store: Store | null): boolean {
  if (!store) return false;
  try {
    store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Over the browser's storage allowance. The caller tells the reader the
    // script will not survive a reload, instead of pretending it was kept.
    return false;
  }
}

export function loadSettings(store: Store | null = browserStore()): TeleprompterSettings {
  return cleanSettings(read(SETTINGS_KEY, store));
}

export function saveSettings(settings: TeleprompterSettings, store: Store | null = browserStore()): boolean {
  return write(SETTINGS_KEY, cleanSettings(settings), store);
}

export function loadScript(store: Store | null = browserStore()): TeleprompterScript {
  const raw = read(SCRIPT_KEY, store) as Record<string, unknown> | null;
  return {
    title: raw && typeof raw.title === 'string' ? raw.title : '',
    text: raw && typeof raw.text === 'string' ? raw.text : '',
  };
}

/** False means this browser did NOT keep it — say so, never assume. */
export function saveScript(script: TeleprompterScript, store: Store | null = browserStore()): boolean {
  return write(SCRIPT_KEY, { title: script.title, text: script.text }, store);
}

/** The saved script the box was last opened from or saved as, or '' for none. */
export function loadOpenId(store: Store | null = browserStore()): string {
  const raw = read(OPEN_ID_KEY, store);
  return typeof raw === 'string' ? raw : '';
}

export function saveOpenId(id: string, store: Store | null = browserStore()): boolean {
  return write(OPEN_ID_KEY, id, store);
}

/** Has the one-time offer to save this browser's old script to the project been answered? */
export function loadOffered(store: Store | null = browserStore()): boolean {
  return read(OFFERED_KEY, store) === true;
}

export function saveOffered(store: Store | null = browserStore()): boolean {
  return write(OFFERED_KEY, true, store);
}
