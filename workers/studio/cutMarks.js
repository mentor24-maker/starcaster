'use strict';

/**
 * The CUT MARKS — what to take out of one recording.
 *
 * Reel Spinner 1b (86bcwaw8a). Pure: no network, no files, no clock. Given two
 * whisper transcripts of the same audio and ffmpeg's silence report, it says
 * which stretches are "um"s, repeated words, short false starts, and pauses
 * long enough to shorten. workers/studio/cutMarksPass.js (1c) runs it on
 * every transcribed recording; 1d shows the marks on the Footage screen.
 *
 * WHY TWO TRANSCRIPTS (measured on the Mini, 2026-11-01, five minutes of a
 * Zoom call — the fixture under scripts/builder/fixtures/studio-cut-marks/).
 * whisper tidies speech by default: the pipeline's settings wrote 1 filler in
 * 783 words and dropped every repeated word. With VERBATIM_PROMPT it wrote 24
 * fillers in 804 words and kept the repeats — but it also CHANGED real words
 * ("just bash my hands. Yeah, and so" became "just, yeah, yeah, yeah, and, and
 * so"). So the verbatim transcript is never trusted on its own:
 *
 *   A word is only a cut candidate if it is in the verbatim transcript and NOT
 *   in the clean one — an extra the clean pass tidied away. Where the two
 *   disagree any other way (a word swapped, a word only the clean pass heard),
 *   nothing nearby is marked. When unsure, keep the speech.
 *
 * Everyone's speech is treated the same — guests too, no speaker detection
 * (Dane, 2026-11-01).
 */

const { whisperArgs } = require('./transcribePass.js');

/**
 * Bump when any rule below changes, so stored marks can say which rules made
 * them. Text, because video_cut_marks.rules_version is.
 */
const RULES_VERSION = '1';

/** The hint that makes whisper write what was said rather than what was meant. */
const VERBATIM_PROMPT = 'Umm, uh, so, like, I mean, you know, I- I was, uh, thinking, hmm.';

/**
 * Pauses: a silence longer than PAUSE_MIN_S is shortened so PAUSE_KEEP_S
 * stays, half on each side. Dane's numbers (2026-11-01: "shorten to a beat").
 */
const PAUSE_MIN_S = 1.0;
const PAUSE_KEEP_S = 0.5;

/**
 * How hard to trim (SC-986): Dane's per-project Gentle / Normal / Tight choice,
 * on Assets › Footage. `normal` is the numbers above, exactly: its marks must
 * not move. `roomS` is how much quiet to leave beside a removed "um" or
 * repeat — taken only from silence already there, never from the word's sound.
 */
const TRIM_STRENGTHS = {
  gentle: { pauseMinS: 1.5, pauseKeepS: 0.8, roomS: 0.15 },
  normal: { pauseMinS: PAUSE_MIN_S, pauseKeepS: PAUSE_KEEP_S, roomS: 0 },
  tight: { pauseMinS: 0.7, pauseKeepS: 0.35, roomS: 0 },
};
const DEFAULT_TRIM = 'normal';

/** The shortest silence silencedetect must report to find room beside a removed word. */
const ROOM_SILENCE_MIN_S = 0.1;

/** Anything not one of the three is Normal. */
function trimSettings(strength) {
  const key = String(strength == null ? '' : strength).trim().toLowerCase();
  return { strength: TRIM_STRENGTHS[key] ? key : DEFAULT_TRIM, ...TRIM_STRENGTHS[TRIM_STRENGTHS[key] ? key : DEFAULT_TRIM] };
}

/** What the cut-marks row stores to say which choice made it. Normal stays '1'. */
function rulesVersionFor(strength, scripted = false) {
  const { strength: key } = trimSettings(strength);
  const base = key === DEFAULT_TRIM ? RULES_VERSION : `${RULES_VERSION}+${key}`;
  // SC-998: a run that read a linked script found retakes by other rules, so
  // it says so. An unscripted run is byte-identical to before.
  return scripted ? `${base}+script` : base;
}

/**
 * The level ffmpeg's silencedetect calls silence. Measured on the Mini,
 * 2026-11-01, over the first 600 s of each analysis WAV, as the loudness of
 * every 0.1 s window (RMS dB; p10 ≈ the room when nobody speaks, p50/p90 ≈
 * speech), and how many >1.0 s silences each threshold finds:
 *
 *   recording                         p10    p50    p90   -30dB -35dB -40dB -45dB
 *   Zoom call (77602703, 2026-10-15)  -60.4  -27.4  -19.5    19    14    11    10
 *   iPhone talking (IMG_1962)         -56.4  -37.8  -25.9    21    15    12    10
 *   iPhone, noisy room (IMG_1636)     -39.9  -31.7  -22.9     0     0     0     0
 *   iPhone, quiet room (IMG_2022)     -61.6  -57.4  -50.8    18    52    85    85
 *
 * -35 dB sits well between the room and the speech on the Zoom call and the
 * talking clip, where Studio's footage mostly comes from. The noisy room never
 * gets below -40 dB, so no threshold finds a pause there — the safe failure,
 * nothing is cut. The quiet room is the dangerous one: it is nearly all room
 * tone (whisper invented "All right" 25 times over it), and at -35 dB 739 s of
 * its 754 s reads as silence. That is why a pause is never shortened where a
 * word starts inside it (`pauseMarks`): on that clip the guard drops 24 of the
 * 65 silences at -35 dB. A level derived per recording from its own p10/p90 is
 * the better rule if quiet recordings turn out to matter; this is not it.
 */
const SILENCE_NOISE_DB = -35;

/** Up to this many words count as one repeat or one false start. */
const MAX_RUN_WORDS = 4;

/**
 * An extra this close to a disagreement is not trusted: when the two passes
 * heard different words a word or two away, the alignment itself is a guess.
 * Counted in agreed words between the two.
 */
const ANCHOR_WORDS = 2;

/** Times within this many seconds are the same instant. */
const EPS = 0.005;

const FILLER = /^(?:u+h*m+|u+h+|e+r+|a+h+|h+m+)$/;

/** "Umm," → "umm"; "I-" → "i"; "don't" → "dont". Case and punctuation are not words. */
function norm(word) {
  return String(word == null ? '' : word).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isFiller(word) {
  return FILLER.test(norm(word));
}

/** The whisper arguments for the verbatim pass: the pipeline's own, plus the hint. */
function verbatimWhisperArgs(settings) {
  return [...whisperArgs(settings), '--prompt', VERBATIM_PROMPT];
}

/** The silencedetect filter for SILENCE_NOISE_DB and PAUSE_MIN_S. */
function silencedetectFilter(noiseDb = SILENCE_NOISE_DB, minS = PAUSE_MIN_S) {
  return `silencedetect=noise=${noiseDb}dB:d=${minS}`;
}

/**
 * The shortest silence to ask ffmpeg for under a choice: the pause length, or
 * the short one that finds room beside a removed word when the choice keeps any.
 */
function silenceMinFor(strength) {
  const t = trimSettings(strength);
  return t.roomS > 0 ? Math.min(t.pauseMinS, ROOM_SILENCE_MIN_S) : t.pauseMinS;
}

/**
 * ffmpeg's silencedetect stderr → `[{ start, end }]` in seconds.
 * A silence still open when the file ends has `end: null` — the caller knows
 * the duration, this text does not. A start just below zero (ffmpeg prints
 * one at the very top of a file) is read as zero.
 */
function parseSilencedetect(stderr) {
  const out = [];
  let open = null;
  for (const line of String(stderr == null ? '' : stderr).split('\n')) {
    const start = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (start) {
      open = Math.max(0, Number(start[1]));
      continue;
    }
    const end = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (end && open !== null) {
      out.push({ start: open, end: Number(end[1]) });
      open = null;
    }
  }
  if (open !== null) out.push({ start: open, end: null });
  return out.filter((s) => Number.isFinite(s.start) && (s.end === null || s.end > s.start));
}

/**
 * Myers' diff of two word lists → one op per word, in order:
 * `eq` (both), `ins` (only in b, the verbatim pass), `del` (only in a, the clean pass).
 * O((N+M)·D) time and O(D²) memory, so an hour of speech with a few hundred
 * differences stays small.
 */
function diffWords(a, b) {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d += 1) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x += 1; y += 1; }
      v[off + k] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
  }

  const ops = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d -= 1) {
    const prev = trace[d];
    const at = (k) => prev[k + d + 1];
    const k = x - y;
    const prevK = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) { x -= 1; y -= 1; ops.push({ op: 'eq', a: x, b: y }); }
    if (prevK === k + 1) ops.push({ op: 'ins', b: prevY });
    else ops.push({ op: 'del', a: prevX });
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) { x -= 1; y -= 1; ops.push({ op: 'eq', a: x, b: y }); }
  return ops.reverse();
}

/**
 * Line the two transcripts up. Returns, for every verbatim word, whether the
 * clean pass has it (`eq`) or it is an extra, and the stretches where they
 * differ (`hunks`): `trusted` only for a pure run of extras with no other
 * disagreement within ANCHOR_WORDS agreed words.
 */
function align(cleanWords, verbatimWords) {
  const a = cleanWords.map((w) => norm(w.word));
  const vIdx = [];
  for (let i = 0; i < verbatimWords.length; i += 1) if (norm(verbatimWords[i].word)) vIdx.push(i);
  const b = vIdx.map((i) => norm(verbatimWords[i].word));
  const aKeep = [];
  for (let i = 0; i < a.length; i += 1) if (a[i]) aKeep.push(a[i]);

  const ops = diffWords(aKeep, b);
  const inClean = new Array(b.length).fill(false);
  const hunks = [];
  let cur = null;
  let bPos = 0;
  for (const o of ops) {
    if (o.op === 'eq') {
      inClean[o.b] = true;
      bPos = o.b + 1;
      cur = null;
      continue;
    }
    if (!cur) { cur = { start: bPos, end: bPos, dels: 0 }; hunks.push(cur); }
    if (o.op === 'ins') { cur.end = o.b + 1; bPos = o.b + 1; } else cur.dels += 1;
  }

  // Slide each run of extras as far left as the words allow, so of "because,
  // because" it is the FIRST copy that reads as the extra.
  for (const h of hunks) {
    if (h.dels) continue;
    while (h.start > 0 && inClean[h.start - 1] && b[h.start - 1] === b[h.end - 1]) {
      inClean[h.start - 1] = false;
      inClean[h.end - 1] = true;
      h.start -= 1;
      h.end -= 1;
    }
  }

  // Agreed words before each position, to measure the distance between hunks.
  const agreed = new Int32Array(b.length + 1);
  for (let i = 0; i < b.length; i += 1) agreed[i + 1] = agreed[i] + (inClean[i] ? 1 : 0);
  const between = (from, to) => (to > from ? agreed[to] - agreed[from] : 0);
  for (const h of hunks) {
    h.trusted = h.dels === 0 && h.end > h.start && !hunks.some((g) => g !== h && g.dels
      && (g.end <= h.start ? between(g.end, h.start) : between(h.end, g.start)) < ANCHOR_WORDS);
  }
  return { b, vIdx, inClean, hunks };
}

/**
 * Within one trusted run of extras [start, end) of the verbatim sequence `b`,
 * say which words are a filler, a repeat or a false start. A word none of the
 * rules explains is kept.
 */
function classifyRun(b, start, end) {
  const found = [];
  const nonFillerAfter = (from, count) => {
    const out = [];
    for (let j = from; j < b.length && out.length < count; j += 1) if (!FILLER.test(b[j])) out.push(b[j]);
    return out;
  };
  const nonFillerBefore = (to, count) => {
    const out = [];
    for (let j = to - 1; j >= 0 && out.length < count; j -= 1) if (!FILLER.test(b[j])) out.unshift(b[j]);
    return out;
  };
  const same = (xs, ys) => xs.length === ys.length && xs.every((x, i) => x === ys[i]);

  let i = start;
  while (i < end) {
    if (FILLER.test(b[i])) { found.push({ kind: 'filler', from: i, to: i + 1 }); i += 1; continue; }
    let k = Math.min(MAX_RUN_WORDS, end - i);
    for (; k >= 1; k -= 1) {
      const run = b.slice(i, i + k);
      if (run.some((w) => FILLER.test(w))) continue;
      if (same(run, nonFillerAfter(i + k, k)) || same(run, nonFillerBefore(i, k))) break;
    }
    if (k >= 1) { found.push({ kind: 'repeat', from: i, to: i + k }); i += k; continue; }
    if (end - i >= 2 && end - i <= MAX_RUN_WORDS && end < b.length && b[i] === b[end]) {
      found.push({ kind: 'false_start', from: i, to: end });
      break;
    }
    i += 1;
  }
  return found;
}

const WHY = {
  filler: 'A filler word ("um", "uh") that the clean transcript left out.',
  repeat: 'A word said twice in a row; the clean transcript has it once, so the first copy goes.',
  false_start: 'A start that was abandoned and begun again with the same word. Weaker evidence than a filler or a repeat.',
};

function pauseWhy(t) {
  const side = t.strength === DEFAULT_TRIM ? 'a quarter second each side' : `${Math.round(t.pauseKeepS * 500) / 1000} s each side`;
  return `A silence longer than ${t.pauseMinS} s, shortened so ${t.pauseKeepS} s stays — ${side}.`;
}

/**
 * The pause marks: each silence longer than PAUSE_MIN_S, stored whole with
 * `keep_s: PAUSE_KEEP_S` — the shape lib/videoCutMarksStore.js keeps, where a
 * pause is shortened, not removed. A silence with a kept word starting inside
 * what would be cut is not silence — the room is loud or the speaker is
 * quiet — so it is left alone.
 */
function pauseMarks(silences, keptStarts, durationS, t = trimSettings()) {
  const PAUSE_MIN_S = t.pauseMinS;
  const PAUSE_KEEP_S = t.pauseKeepS;
  const marks = [];
  for (const s of silences) {
    const end = Math.min(s.end == null ? durationS : s.end, durationS);
    if (!Number.isFinite(s.start) || !Number.isFinite(end)) continue;
    if (end - s.start <= PAUSE_MIN_S + EPS) continue;
    const from = s.start + PAUSE_KEEP_S / 2;
    const to = end - PAUSE_KEEP_S / 2;
    if (keptStarts.some((t) => t > from + EPS && t < to - EPS)) continue;
    marks.push({ start: s.start, end, kind: 'pause', keep_s: PAUSE_KEEP_S, words: '', why: pauseWhy(t) });
  }
  return marks;
}

/**
 * A word's end is the next word's start (docs/STUDIO.md, "Word timing"), so
 * the last word before a pause stretches across it. The silence report says
 * where the sound actually stopped: a word mark ends where a silence begins
 * and starts where one ends. Then a word mark and a pause never overlap, and
 * each keeps its own kind.
 */
function trimToSound(mark, silences, durationS) {
  let { start, end } = mark;
  for (const s of silences) {
    const sEnd = s.end == null ? durationS : s.end;
    if (s.start > start + EPS && s.start < end) end = s.start;
    if (sEnd > start && sEnd < end - EPS && s.start <= start + EPS) start = sEnd;
  }
  return { ...mark, start, end };
}

/**
 * Leave up to `roomS` of quiet at each edge of a removed word, where silence
 * is already there: the part of the mark inside a silence is silent, so
 * cutting less of it costs none of the word. A mark the room would use up
 * entirely is left as it was.
 */
function giveRoom(mark, silences, roomS, durationS) {
  if (!(roomS > 0)) return mark;
  let { start, end } = mark;
  for (const s of silences) {
    const sEnd = s.end == null ? durationS : s.end;
    if (s.start <= start + EPS && sEnd > start + EPS) {
      start = Math.min(end, start + Math.min(roomS, Math.min(sEnd, end) - start));
      break;
    }
  }
  for (const s of silences) {
    const sEnd = s.end == null ? durationS : s.end;
    if (s.start < end - EPS && sEnd >= end - EPS) {
      end = Math.max(start, end - Math.min(roomS, end - Math.max(s.start, start)));
      break;
    }
  }
  return end - start > EPS ? { ...mark, start, end } : mark;
}

/**
 * RETAKES (SC-998): where a linked teleprompter script says what was meant to
 * be read, a line read twice has an abandoned earlier take.
 *
 * How a take is recognised, and why it is this strict: a take of a script line
 * is a place in the word-for-word transcript where the line's OPENING words
 * come in order, exactly — the first RETAKE_OPEN_WORDS of them. No substitution
 * is allowed: with one, "we are going to be late" read twice matched the line
 * "we are going to talk about…" (4 of 5), a false retake. whisper mishearing
 * an opening word only costs a retake left in. A line shorter than
 * RETAKE_MIN_LINE_WORDS is never matched: "Thanks for watching." appears in
 * ordinary speech and one shared common word is not evidence. Two script lines
 * that open with the same words cannot be told apart, so neither is matched.
 * Fillers in the speech are skipped over, not counted. Every number errs
 * toward keeping speech, the file's rule: a miss costs a retake left in, a
 * false match costs a real read removed.
 */
const RETAKE_OPEN_WORDS = 5;
const RETAKE_MIN_LINE_WORDS = 4;
/** A take that stops this many words past its opening, then restarts, is an abandoned try. */
const RETAKE_STOP_WORDS = 1;
/** A take is a full read when it reaches the line's last word with at least this share of the line's words in order. */
const RETAKE_FULL_SHARE = 0.8;
/**
 * A take is cut only when its restart follows right after it: the next take of the
 * same line must start within this many seconds of where the abandoned one's own
 * words end. A recap a minute later is never evidence of an earlier try (Dane chose
 * this rule, SC-998 option A, after four review rounds of recaps cutting good reads).
 */
const RETAKE_RESTART_GAP_S = 4;
const RETAKE_LINE_MAX_CHARS = 300;

/** The script's non-empty lines, a line of several sentences split at its sentence ends. */
function scriptLines(scriptText) {
  const out = [];
  for (const raw of String(scriptText == null ? '' : scriptText).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const sentences = line.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
    for (const text of sentences.length ? sentences : [line]) {
      const words = text.split(/\s+/).map(norm).filter(Boolean);
      if (words.length) out.push({ text, words });
    }
  }
  return out;
}

/**
 * The retake marks for one recording: `[{ start, end, kind: 'retake', keep_s: 0,
 * words, why, line }]`, for every ABANDONED take of a script line that a later
 * take of the same line follows. A full read is never marked. A mark runs from
 * the take's first word to the end of its own words, never to the restart.
 */
function retakeMarks({ scriptText = '', verbatimWords = [] } = {}) {
  const lines = scriptLines(scriptText).filter((l) => l.words.length >= RETAKE_MIN_LINE_WORDS);
  if (!lines.length || !Array.isArray(verbatimWords)) return [];

  // Speech tokens: no fillers, no empty words; `at` is the index in verbatimWords.
  const tokens = [];
  for (let i = 0; i < verbatimWords.length; i += 1) {
    const w = norm(verbatimWords[i] && verbatimWords[i].word);
    if (w && !FILLER.test(w)) tokens.push({ w, at: i });
  }

  const opening = (l) => l.words.slice(0, RETAKE_OPEN_WORDS);
  const key = (l) => opening(l).join(' ');
  const usable = lines.filter((l) => lines.filter((o) => key(o) === key(l)).length === 1);

  const takes = []; // { line, from, to } token indexes; `to` filled in below
  for (const line of usable) {
    const open = opening(line);
    for (let i = 0; i + open.length <= tokens.length; i += 1) {
      if (open.every((w, j) => tokens[i + j].w === w)) takes.push({ line, from: i });
    }
  }
  takes.sort((a, b) => a.from - b.from);
  // One place in the speech is one take: where two lines claim the same start, neither is trusted.
  const claimed = takes.filter((t, i) => !takes.some((o, k) => k !== i && o.from === t.from));

  // Opening words alone are not evidence: "today we are going to be late" opens
  // exactly like "today we are going to talk about…". A take counts only when the
  // speech keeps following the line past its opening (the next word is the line's
  // next word), or stops dead at the opening (another take starts within
  // RETAKE_STOP_WORDS of it). Speech that opens like the line and then wanders off
  // is off-script talk, and is kept.
  const confidentAll = claimed.filter((t) => {
    const openEnd = t.from + RETAKE_OPEN_WORDS;
    if (t.line.words.length <= RETAKE_OPEN_WORDS) return true;
    if (openEnd < tokens.length && tokens[openEnd].w === t.line.words[RETAKE_OPEN_WORDS]) return true;
    return claimed.some((o) => o !== t && o.from >= openEnd && o.from <= openEnd + RETAKE_STOP_WORDS);
  });

  // A take of line A is not evidence when it sits INSIDE a confident read of a
  // different line B ("the toss is the most important part" appears inside
  // "Remember that the toss is the most important part of all"). Walk the takes
  // in order; each kept take claims the stretch its line's words cover, and a
  // take of another line that starts inside that stretch is dropped.
  const spanEnd = (take) => {
    const bound = Math.min(tokens.length, take.from + take.line.words.length * 2);
    let pos = take.from;
    let matched = 0;
    for (const word of take.line.words) {
      for (let k = pos; k < bound; k += 1) {
        if (tokens[k].w === word) { matched += 1; pos = k + 1; break; }
      }
    }
    return matched >= RETAKE_FULL_SHARE * take.line.words.length ? pos : take.from + RETAKE_OPEN_WORDS;
  };
  const kept = [];
  const claimedUntil = [];
  for (const t of confidentAll) {
    if (kept.some((o, i) => o.line !== t.line && t.from > o.from && t.from < claimedUntil[i])) continue;
    kept.push(t);
    claimedUntil.push(spanEnd(t));
  }
  const confident = kept;

  const reads = (take, upTo) => {
    let pos = take.from;
    let matched = 0;
    let lastHit = false;
    take.line.words.forEach((word, n) => {
      for (let k = pos; k < upTo; k += 1) {
        if (tokens[k].w === word) { matched += 1; pos = k + 1; lastHit = n === take.line.words.length - 1; return; }
      }
      lastHit = false;
    });
    if (matched < RETAKE_FULL_SHARE * take.line.words.length) return false;
    if (lastHit) return true;
    // A misheard last word ("serves" for "serve") must not turn a full read into an
    // abandoned one: if the line's words were nearly all there AND some other word was
    // spoken in the last one's place before the restart, it was read to the end.
    return pos < upTo;
  };

  const marks = [];
  const byLine = new Map();
  for (const t of confident) {
    if (!byLine.has(t.line)) byLine.set(t.line, []);
    byLine.get(t.line).push(t);
  }
  for (const [line, mine] of byLine) {
    // Takes of one line cannot overlap: a start inside the previous take's opening is the same take.
    const spaced = mine.filter((t, i) => i === 0 || t.from >= mine[i - 1].from + Math.min(RETAKE_OPEN_WORDS, line.words.length));
    if (spaced.length < 2) continue;
    // A read never counts words past where another script line's take begins.
    const upTo = (idx) => {
      const t = spaced[idx];
      let end = idx + 1 < spaced.length ? spaced[idx + 1].from : Math.min(tokens.length, t.from + line.words.length * 2);
      const other = claimed.find((o) => o.line !== line && o.from > t.from && o.from < end);
      if (other) end = other.from;
      return end;
    };
    // Only an ABANDONED take is cut: one that does not itself reach the line's end,
    // with a later take of the same line after it. A full read is never cut on the
    // strength of a later match (a recap, a repeated phrase): every such probe in
    // review turned into removing good speech. A line read twice in full keeps both.
    for (let idx = 0; idx + 1 < spaced.length; idx += 1) {
      const t = spaced[idx];
      if (reads(t, upTo(idx))) continue;
      // The mark ends where this take's own words end — the opening, then the line's
      // next words while they keep coming (a few words of slack) — never at the restart,
      // so speech between the try and the restart stays.
      const limit = upTo(idx);
      let pos = Math.min(limit, t.from + RETAKE_OPEN_WORDS);
      for (let n = RETAKE_OPEN_WORDS; n < line.words.length; n += 1) {
        let hit = -1;
        for (let k = pos; k < Math.min(limit, pos + 3); k += 1) {
          if (tokens[k].w === line.words[n]) { hit = k; break; }
        }
        if (hit < 0) break;
        pos = hit + 1;
      }
      const endTok = pos - 1; // last word of the take
      const first = verbatimWords[tokens[t.from].at];
      const last = verbatimWords[tokens[endTok].at];
      const start = Number(first.start);
      const end = Number(last.end);
      if (!(Number.isFinite(start) && Number.isFinite(end) && end > start)) continue;
      // The restart must come right after this try, or it is not a retake of it.
      const restart = verbatimWords[tokens[spaced[idx + 1].from].at];
      const restartAt = Number(restart && restart.start);
      if (!(Number.isFinite(restartAt) && restartAt - end <= RETAKE_RESTART_GAP_S)) continue;
      const shown = line.text.length > RETAKE_LINE_MAX_CHARS ? `${line.text.slice(0, RETAKE_LINE_MAX_CHARS - 1)}…` : line.text;
      marks.push({
        start,
        end,
        kind: 'retake',
        keep_s: 0,
        words: verbatimWords.slice(tokens[t.from].at, tokens[endTok].at + 1).map((w) => w.word).join(' '),
        why: `An earlier take of the script line "${shown}": the last full read is kept.`,
        line: shown,
      });
    }
  }
  return marks.sort((a, b) => a.start - b.start);
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * What to cut from one recording.
 *
 * @param {object} input
 * @param {Array<{start,end,word}>} input.cleanWords    words from the pipeline's own whisper settings
 * @param {Array<{start,end,word}>} input.verbatimWords words from `verbatimWhisperArgs`, same audio
 * @param {Array<{start,end}>}      input.silences      `parseSilencedetect` of the same audio
 * @param {number}                  input.durationS     the audio's length
 * @returns {{ marks: Array<{start,end,kind,keep_s,words,why}>, cutS: number, rulesVersion: string }}
 *   `marks` in the shape lib/videoCutMarksStore.js keeps, sorted, never
 *   overlapping (overlaps merge); `cutS` the seconds they remove, computed
 *   the way the store computes it.
 */
function findCutMarks({ cleanWords = [], verbatimWords = [], silences = [], durationS = null, strength = DEFAULT_TRIM, retakes = null } = {}) {
  const t = trimSettings(strength);
  const duration = Number.isFinite(Number(durationS)) && Number(durationS) > 0 ? Number(durationS) : Infinity;
  const every = (Array.isArray(silences) ? silences : []).filter((s) => s && Number.isFinite(s.start));
  // Pauses, and where a word mark stops at sound, only ever see silences as
  // long as the choice's pause; the short ones are for room beside a removed word.
  const quiet = t.roomS > 0
    ? every.filter((s) => (s.end == null ? Infinity : s.end - s.start) >= t.pauseMinS - EPS)
    : every;
  const { b, vIdx, inClean, hunks } = align(cleanWords, verbatimWords);

  // Starts of every word the cut must keep. A verbatim word's start is its
  // own audio; the clean pass's starts are a second opinion on where speech is.
  const keptVerbatimStarts = [];
  for (let i = 0; i < b.length; i += 1) if (inClean[i]) keptVerbatimStarts.push(Number(verbatimWords[vIdx[i]].start));
  const keptStarts = keptVerbatimStarts.concat(cleanWords.map((w) => Number(w.start)))
    .filter(Number.isFinite);

  const raw = [];
  for (const h of hunks) {
    if (!h.trusted) continue;
    for (const f of classifyRun(b, h.start, h.end)) {
      const start = Number(verbatimWords[vIdx[f.from]].start);
      const end = Number(verbatimWords[vIdx[f.to - 1]].end);
      if (!(end > start)) continue;
      // Never cut into a word both passes heard.
      if (keptVerbatimStarts.some((t) => t > start + EPS && t < end - EPS)) continue;
      const words = verbatimWords.slice(vIdx[f.from], vIdx[f.to - 1] + 1).map((w) => w.word).join(' ');
      raw.push(giveRoom(
        trimToSound({ start, end, kind: f.kind, keep_s: 0, words, why: WHY[f.kind] }, quiet, duration),
        every, t.roomS, duration,
      ));
    }
  }
  raw.push(...pauseMarks(quiet, keptStarts, duration, t));
  if (Array.isArray(retakes)) raw.push(...retakes.map((m) => ({ ...m })));

  const sorted = raw
    .map((m) => ({ ...m, start: round3(Math.max(0, m.start)), end: round3(Math.min(duration, m.end)) }))
    .filter((m) => m.end - m.start > EPS)
    .sort((x, y) => x.start - y.start || x.end - y.end);

  // Overlaps merge. Two of one kind become one mark; a mark overlapping one
  // of another kind keeps only the part after it, so every mark still has
  // exactly one kind and the time is never counted twice.
  const marks = [];
  for (const m of sorted) {
    const prev = marks[marks.length - 1];
    if (prev && m.start < prev.end - EPS) {
      if (m.kind === prev.kind) {
        prev.end = Math.max(prev.end, m.end);
        prev.words = [prev.words, m.words].filter(Boolean).join(' ');
        continue;
      }
      if (m.end <= prev.end + EPS) continue;
      m.start = prev.end;
      m.keep_s = Math.min(m.keep_s, round3(m.end - m.start));
    }
    marks.push({ ...m });
  }
  const cutS = round3(marks.reduce((sum, m) => sum + (m.end - m.start - m.keep_s), 0));
  return { marks, cutS, rulesVersion: rulesVersionFor(t.strength, Array.isArray(retakes)), strength: t.strength };
}

module.exports = {
  RULES_VERSION,
  VERBATIM_PROMPT,
  PAUSE_MIN_S,
  PAUSE_KEEP_S,
  SILENCE_NOISE_DB,
  TRIM_STRENGTHS,
  DEFAULT_TRIM,
  trimSettings,
  rulesVersionFor,
  silenceMinFor,
  findCutMarks,
  retakeMarks,
  scriptLines,
  parseSilencedetect,
  verbatimWhisperArgs,
  silencedetectFilter,
  isFiller,
  diffWords,
};
