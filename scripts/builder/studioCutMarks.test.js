'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Reel Spinner 1b (86bcwaw8a) — the cut-mark rules.
 *
 * The fixture is REAL: five minutes (600–900 s, so times here run 0–300) of
 * Zoom call 77602703-5c1f-4389-915a-d5181ec76d63, transcribed on the Mini on
 * 2026-11-01 with the pipeline's whisper settings (clean.json) and with
 * verbatimWhisperArgs (verbatim.json), plus ffmpeg silencedetect at
 * SILENCE_NOISE_DB. The JSON is trimmed to the fields parseWhisperJson reads,
 * and goes through that same reader — the one production uses.
 */

const { parseWhisperJson, whisperArgs } = require('../../workers/studio/transcribePass.js');
const {
  findCutMarks,
  parseSilencedetect,
  verbatimWhisperArgs,
  silencedetectFilter,
  isFiller,
  diffWords,
  RULES_VERSION,
  VERBATIM_PROMPT,
} = require('../../workers/studio/cutMarks.js');
const { marksOrError, totalCut, MARK_KINDS } = require('../../lib/videoCutMarksStore.js');

const FIXTURE = path.join(__dirname, 'fixtures', 'studio-cut-marks');

function readWords(name) {
  const parsed = parseWhisperJson(fs.readFileSync(path.join(FIXTURE, name), 'utf8'));
  assert.equal(parsed.ok, true, `${name} must parse with the production reader`);
  return parsed.words;
}

const clean = readWords('clean.json');
const verbatim = readWords('verbatim.json');
const silences = parseSilencedetect(fs.readFileSync(path.join(FIXTURE, 'silencedetect.txt'), 'utf8'));
const result = findCutMarks({ cleanWords: clean, verbatimWords: verbatim, silences, durationS: 300 });

const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9]/g, '');
const inMark = (t) => result.marks.some((m) => t >= m.start - 0.005 && t < m.end - 0.005);
const cutWords = verbatim.filter((w) => inMark(w.start));

/** Where a run of words starts in the verbatim transcript. */
function findRun(words, run) {
  for (let i = 0; i + run.length <= words.length; i += 1) {
    if (run.every((r, j) => norm(words[i + j].word) === r)) return i;
  }
  return -1;
}

test('the fixture is the measured one: 783 clean words with 1 filler, 804 verbatim with 24', () => {
  assert.equal(clean.length, 783);
  assert.equal(verbatim.length, 804);
  assert.equal(clean.filter((w) => isFiller(w.word)).length, 1);
  assert.equal(verbatim.filter((w) => isFiller(w.word)).length, 24);
  assert.equal(silences.length, 11);
});

test('the fillers are found — all but the three the rules keep on purpose', () => {
  const fillersCut = cutWords.filter((w) => isFiller(w.word));
  assert.ok(fillersCut.length >= 20, `expected 20+ fillers cut, got ${fillersCut.length}`);
  // The three kept, and why:
  //  131.44 "uh, you, you got" — the clean pass heard "You got, you got": a
  //         disagreement right beside it, so the alignment is a guess.
  //  194.82 "gonna, um," — the clean pass heard "going to,": same.
  //  160.64 "ah" — the clean pass has it too, so it is not an extra.
  const kept = verbatim.filter((w) => isFiller(w.word) && !inMark(w.start)).map((w) => w.start);
  assert.deepEqual(kept, [131.44, 160.64, 194.82]);
});

test('"because, because" yields exactly one repeat, and the second "because" stays', () => {
  const i = findRun(verbatim, ['because', 'because']);
  assert.ok(i >= 0, 'the fixture has "because, because"');
  const first = verbatim[i];
  const second = verbatim[i + 1];
  const repeats = result.marks.filter((m) => m.kind === 'repeat' && m.start <= first.start && m.end > first.start);
  assert.equal(repeats.length, 1);
  assert.equal(repeats[0].words, first.word);
  assert.equal(inMark(second.start), false, 'the second copy is the one kept');
});

test('the "bash my hands" disagreement yields NO mark', () => {
  // clean:    "just bash my hands. Yeah, and so"
  // verbatim: "just, yeah, yeah, yeah, and, and so"
  // The verbatim pass changed real words here; nothing in it may be cut.
  assert.ok(findRun(clean, ['just', 'bash', 'my', 'hands']) >= 0);
  const i = findRun(verbatim, ['just', 'yeah', 'yeah', 'yeah', 'and', 'and', 'so']);
  assert.ok(i >= 0, 'the fixture has the hinted version');
  const from = verbatim[i].start;
  const to = verbatim[i + 6].end;
  const overlapping = result.marks.filter((m) => m.start < to && m.end > from);
  assert.deepEqual(overlapping, [], `marks inside "just … so" (${from}–${to}s)`);
});

test('nothing the clean transcript has is cut — it is still all there in what is kept', () => {
  const cleanNorm = clean.map((w) => norm(w.word)).filter(Boolean);
  const agreed = (b) => diffWords(cleanNorm, b).filter((o) => o.op === 'eq').length;
  const all = verbatim.map((w) => norm(w.word)).filter(Boolean);
  const kept = verbatim.filter((w) => !inMark(w.start)).map((w) => norm(w.word)).filter(Boolean);
  assert.equal(agreed(kept), agreed(all));
});

test('the fixture marks, for the ticket', () => {
  // Printed so the build pass can paste them; the asserts above are the proof.
  const lines = result.marks.map((m) => `${m.start.toFixed(2)}–${m.end.toFixed(2)} ${m.kind}`
    + `${m.words ? ` "${m.words}"` : ''}${m.keep_s ? ` (keeps ${m.keep_s}s)` : ''}`);
  console.log(`${lines.join('\n')}\n${result.marks.length} marks, ${result.cutS}s removed of 300s`);
  assert.ok(result.cutS > 0 && result.cutS < 60);
  assert.equal(result.rulesVersion, RULES_VERSION);
  for (let i = 1; i < result.marks.length; i += 1) {
    assert.ok(result.marks[i].start >= result.marks[i - 1].end, 'marks are sorted and do not overlap');
  }
});

test('the marks are exactly what lib/videoCutMarksStore.js keeps, and cutS is its total', () => {
  // 1c hands these straight to upsertCutMarks; the store refuses a bad mark
  // with a 400, so a shape drift here would fail every recording there.
  const checked = marksOrError(result.marks);
  assert.equal(checked.ok, true, checked.error);
  assert.deepEqual(checked.value, result.marks, 'the store keeps every key and drops none');
  assert.equal(totalCut(checked.value), result.cutS);
  assert.ok(result.marks.every((m) => MARK_KINDS.includes(m.kind)));
  assert.equal(typeof result.rulesVersion, 'string');
});

// --- the rules one at a time, on made-up words ---------------------------------

/** Words one per 0.4 s from `t0`, the way parseWhisperJson shapes them. */
function words(text, t0 = 0, step = 0.4) {
  return text.split(' ').map((word, i) => ({ word, start: t0 + i * step, end: t0 + (i + 1) * step }));
}

test('a repeat cuts the FIRST copy: "I, I was" → the first "I"', () => {
  const { marks } = findCutMarks({ cleanWords: words('so I was there today'), verbatimWords: words('so I, I was there today') });
  assert.deepEqual(marks.map((m) => [m.kind, m.words, m.start]), [['repeat', 'I,', 0.4]]);
});

test('a two-word repeat: "I was, I was going" → "I was,"', () => {
  const { marks } = findCutMarks({
    cleanWords: words('and then I was going home now'),
    verbatimWords: words('and then I was, I was going home now'),
  });
  assert.deepEqual(marks.map((m) => [m.kind, m.words]), [['repeat', 'I was,']]);
});

test('a false start: "I was, I started" → "I was," marked as weaker evidence', () => {
  const { marks } = findCutMarks({
    cleanWords: words('then I started building it'),
    verbatimWords: words('then I was, I started building it'),
  });
  assert.deepEqual(marks.map((m) => [m.kind, m.words]), [['false_start', 'I was,']]);
  assert.match(marks[0].why, /weaker evidence/i);
});

test('an extra the rules cannot explain is kept', () => {
  const { marks } = findCutMarks({
    cleanWords: words('we went to the shop today'),
    verbatimWords: words('we went to the big shop today'),
  });
  assert.deepEqual(marks, []);
});

test('a filler beside a swapped word is kept: when unsure, keep the speech', () => {
  const { marks } = findCutMarks({
    cleanWords: words('and I am going to show you'),
    verbatimWords: words('and I am gonna, um, show you'),
  });
  assert.deepEqual(marks, []);
});

test('a filler the clean pass ALSO heard is not cut', () => {
  const { marks } = findCutMarks({ cleanWords: words('it was, ah, hard'), verbatimWords: words('it was, ah, hard') });
  assert.deepEqual(marks, []);
});

test('fillers: um umm uh uhh er ah hmm, any case, with punctuation', () => {
  for (const w of ['um', 'Umm,', 'uh.', 'UHH', 'er', 'ah,', 'Hmm?', 'ummm']) assert.equal(isFiller(w), true, w);
  for (const w of ['umbrella', 'her', 'aha', 'hum', 'Mm-hmm', 'I', 'and']) assert.equal(isFiller(w), false, w);
});

test('a pause longer than 1.0 s keeps 0.5 s, a quarter second each side', () => {
  const cleanWords = [...words('one two three', 0), ...words('four five', 4)];
  const { marks, cutS } = findCutMarks({ cleanWords, verbatimWords: cleanWords, silences: [{ start: 1.2, end: 4.0 }] });
  assert.deepEqual(marks.map((m) => [m.kind, m.start, m.end, m.keep_s]), [['pause', 1.2, 4, 0.5]]);
  assert.equal(cutS, 2.3);
});

test('a silence of 1.0 s or less is left alone', () => {
  const { marks } = findCutMarks({ silences: [{ start: 1, end: 2 }, { start: 5, end: 5.9 }] });
  assert.deepEqual(marks, []);
});

test('a "silence" with a word starting inside it is not shortened', () => {
  const cleanWords = words('one two three four five six', 0, 0.5);
  const { marks } = findCutMarks({ cleanWords, verbatimWords: cleanWords, silences: [{ start: 0.2, end: 2.8 }] });
  assert.deepEqual(marks, []);
});

test('a silence still open at the end of the file runs to the duration', () => {
  const { marks } = findCutMarks({ silences: [{ start: 8, end: null }], durationS: 10 });
  assert.deepEqual(marks.map((m) => [m.start, m.end, m.keep_s]), [[8, 10, 0.5]]);
});

test('a filler stretched across a pause ends where the sound stopped, so the two never overlap', () => {
  const cleanWords = [...words('so then', 0), ...words('we left', 3)];
  const verbatimWords = [...words('so then uh', 0), ...words('we left', 3)];
  verbatimWords[2].end = 3; // the last word before a pause stretches across it
  const { marks, cutS } = findCutMarks({ cleanWords, verbatimWords, silences: [{ start: 1.0, end: 3.0 }], durationS: 4 });
  assert.deepEqual(marks.map((m) => [m.kind, m.start, m.end, m.keep_s]), [['filler', 0.8, 1, 0], ['pause', 1, 3, 0.5]]);
  assert.equal(cutS, 1.7);
});

test('a mark that would cut into a word both passes heard is refused', () => {
  // A word time can be wrong; the guard is what keeps that from costing speech.
  const cleanWords = words('a b c d e f g h');
  const verbatimWords = words('a b c uh d e um f g h');
  verbatimWords[3].end = verbatimWords[7].start; // "uh" stretched over "d e um"
  const { marks } = findCutMarks({ cleanWords, verbatimWords });
  // "uh" now spans kept words, so it is refused — never cut into "d" or "e".
  assert.deepEqual(marks.map((m) => [m.kind, m.words]), [['filler', 'um']]);
});

test('parseSilencedetect reads ffmpeg\'s lines, a negative start, and an unfinished silence', () => {
  const stderr = [
    'Input #0, wav, from \'cut.wav\':',
    '[silencedetect @ 0x1] silence_start: -0.0123',
    '[silencedetect @ 0x1] silence_end: 1.5 | silence_duration: 1.51',
    'size=N/A time=00:00:05.00 bitrate=N/A speed= 500x',
    '[silencedetect @ 0x1] silence_start: 60.115',
    '[silencedetect @ 0x1] silence_end: 61.184812 | silence_duration: 1.069813',
    '[silencedetect @ 0x1] silence_start: 290.5',
  ].join('\n');
  assert.deepEqual(parseSilencedetect(stderr), [
    { start: 0, end: 1.5 },
    { start: 60.115, end: 61.184812 },
    { start: 290.5, end: null },
  ]);
  assert.deepEqual(parseSilencedetect(''), []);
  assert.deepEqual(parseSilencedetect(null), []);
});

test('verbatimWhisperArgs is the pipeline\'s own arguments plus the hint', () => {
  const settings = { model: 'm.bin', wav: 'a.wav', outBase: 'out', dtw: 'large.v3.turbo', language: 'en' };
  assert.deepEqual(verbatimWhisperArgs(settings), [...whisperArgs(settings), '--prompt', VERBATIM_PROMPT]);
  assert.equal(silencedetectFilter(), 'silencedetect=noise=-35dB:d=1');
});

test('diffWords lines up insertions and deletions', () => {
  const ops = diffWords(['a', 'b', 'c'], ['a', 'x', 'b', 'd']).map((o) => o.op);
  assert.deepEqual(ops.filter((o) => o === 'eq').length, 2);
  assert.deepEqual(ops.filter((o) => o === 'ins').length, 2);
  assert.deepEqual(ops.filter((o) => o === 'del').length, 1);
  assert.deepEqual(diffWords([], []), []);
});

// ── SC-986: how hard to trim ─────────────────────────────────────────────────

const {
  trimSettings, rulesVersionFor, silenceMinFor, TRIM_STRENGTHS,
} = require('../../workers/studio/cutMarks.js');

const run = (strength) => findCutMarks({ cleanWords: clean, verbatimWords: verbatim, silences, durationS: 300, strength });
const pausesOf = (r) => r.marks.filter((m) => m.kind === 'pause');

test('Normal is today: no strength, "normal" and nonsense all give the same marks and version "1"', () => {
  const same = JSON.stringify(result.marks);
  for (const s of ['normal', 'NORMAL', 'nonsense', null, undefined]) {
    const r = run(s);
    assert.equal(JSON.stringify(r.marks), same, String(s));
    assert.equal(r.rulesVersion, RULES_VERSION);
    assert.equal(r.cutS, result.cutS);
  }
  assert.equal(RULES_VERSION, '1');
});

test('Gentle: fewer pauses, each leaving 0.8 s; the version says gentle', () => {
  const g = run('gentle');
  assert.ok(pausesOf(g).length < pausesOf(result).length, `${pausesOf(g).length} vs ${pausesOf(result).length}`);
  for (const m of pausesOf(g)) {
    assert.equal(m.keep_s, 0.8);
    assert.ok(m.end - m.start > 1.5);
  }
  assert.equal(g.rulesVersion, '1+gentle');
});

test('Tight: more pauses, each leaving 0.35 s; the version says tight', () => {
  const t = run('tight');
  // The fixture's silences were measured at 1 s, so it holds none of 0.7-1 s;
  // the synthetic one below is what Tight adds.
  assert.ok(pausesOf(t).length >= pausesOf(result).length);
  for (const m of pausesOf(t)) assert.equal(m.keep_s, 0.35);
  const one = findCutMarks({ silences: [{ start: 1, end: 1.8 }], durationS: 5, strength: 'tight' });
  assert.deepEqual(one.marks.map((m) => [m.kind, m.start, m.end, m.keep_s]), [['pause', 1, 1.8, 0.35]]);
  assert.deepEqual(findCutMarks({ silences: [{ start: 1, end: 1.8 }], durationS: 5 }).marks, []);
  assert.equal(t.rulesVersion, '1+tight');
});

test('on the fixture, Gentle and Tight leave the filler / repeat marks as they were (no short silence beside them)', () => {
  const words = (r) => r.marks.filter((m) => m.kind !== 'pause').map((m) => m.words);
  assert.deepEqual(words(run('gentle')), words(result));
  assert.deepEqual(words(run('tight')), words(result));
});

test('silencedetect asks for 0.1 s on Gentle (to find room), the pause length otherwise', () => {
  assert.equal(silenceMinFor('gentle'), 0.1);
  assert.equal(silenceMinFor('normal'), 1);
  assert.equal(silenceMinFor('tight'), 0.7);
  assert.equal(silencedetectFilter(undefined, silenceMinFor('tight')), 'silencedetect=noise=-35dB:d=0.7');
  assert.equal(trimSettings('x').strength, 'normal');
  assert.equal(rulesVersionFor('tight'), '1+tight');
  assert.deepEqual(Object.keys(TRIM_STRENGTHS), ['gentle', 'normal', 'tight']);
});

function umCase(silences2) {
  const cleanWords = [...words('so then', 0), ...words('we left', 3)];
  const verbatimWords = [...words('so then uh', 0), ...words('we left', 3)];
  return { cleanWords, verbatimWords, silences: silences2, durationS: 5 };
}

test('Gentle keeps up to 0.15 s of the quiet beside a removed "um"; Normal keeps none', () => {
  // "uh" spans 2-3 s on the clock; the sound is only 2.4-2.7 (silence either side).
  const base = umCase([{ start: 2.0, end: 2.4 }, { start: 2.7, end: 3.0 }]);
  base.verbatimWords[2] = { start: 2.0, end: 3.0, word: 'uh' };
  const g = findCutMarks({ ...base, strength: 'gentle' }).marks.find((m) => m.kind === 'filler');
  assert.deepEqual([g.start, g.end], [2.15, 2.85]);
  // Normal never asks for silences this short, so it has none beside the word.
  const n = findCutMarks({ ...umCase([]), verbatimWords: base.verbatimWords, strength: 'normal' }).marks.find((m) => m.kind === 'filler');
  assert.deepEqual([n.start, n.end], [2, 3]);
});

test('Gentle never keeps the removed word\'s own sound: the room is only ever silence', () => {
  const base = umCase([{ start: 2.0, end: 2.1 }, { start: 2.95, end: 3.0 }]);
  base.verbatimWords[2] = { start: 2.0, end: 3.0, word: 'uh' };
  const g = findCutMarks({ ...base, strength: 'gentle' }).marks.find((m) => m.kind === 'filler');
  // Only 0.1 s of silence in front and 0.05 s behind: that is all that can be kept.
  assert.deepEqual([g.start, g.end], [2.1, 2.95]);
});

test('Gentle with no silence beside the word adds nothing', () => {
  const base = umCase([]);
  const g = findCutMarks({ ...base, strength: 'gentle' }).marks.find((m) => m.kind === 'filler');
  const n = findCutMarks({ ...base, strength: 'normal' }).marks.find((m) => m.kind === 'filler');
  assert.deepEqual([g.start, g.end], [n.start, n.end]);
});

// ── SC-998: retakes, found by lining the speech up against a linked script ──

const { retakeMarks } = require('../../workers/studio/cutMarks.js');

/** Words at one per half second, from a sentence list. */
function speak(sentences, startAt = 0) {
  const words = [];
  let t = startAt;
  for (const w of sentences.join(' ').split(/\s+/)) {
    words.push({ start: t, end: t + 0.4, word: w });
    t += 0.5;
  }
  return words;
}

const SCRIPT = [
  'Welcome to the show today, friends.',
  'We are going to talk about growing tomatoes in small gardens.',
  'Thanks for watching and see you next time.',
].join('\n');

test('SC-998: a line read three times (two abandoned) gets two retakes naming the line; the full read is untouched', () => {
  const words = speak([
    'Welcome to the show today friends.',
    'We are going to talk',                       // abandoned
    'We are going to talk about growing',         // abandoned
    'We are going to talk about growing tomatoes in small gardens.', // full
    'Thanks for watching and see you next time.',
  ]);
  const marks = retakeMarks({ scriptText: SCRIPT, verbatimWords: words });
  assert.equal(marks.length, 2);
  assert.ok(marks.every((m) => m.kind === 'retake' && m.keep_s === 0));
  assert.equal(marks[0].line, 'We are going to talk about growing tomatoes in small gardens.');
  assert.equal(marks[0].words, 'We are going to talk');
  assert.equal(marks[0].start, words[6].start);
  assert.equal(marks[0].end, words[10].end, 'a take runs to the end of its own words');
  assert.equal(marks[1].end, words[17].end, 'the second abandoned take ends at its own last word');
  assert.match(marks[0].why, /earlier take of the script line "We are going/);
  assert.ok(marks[1].end <= words[18].start, 'the full read is untouched');
  assert.ok(marks[0].end <= words[11].start && marks[1].end < words[18].start);
});

test('SC-998: a line read once in full is never marked, even next to a retaken line', () => {
  const words = speak([
    'Welcome to the show today',
    'Welcome to the show today friends.',
    'We are going to talk about growing tomatoes in small gardens.',
  ]);
  const marks = retakeMarks({ scriptText: SCRIPT, verbatimWords: words });
  assert.equal(marks.length, 1);
  assert.match(marks[0].line, /^Welcome/);
});

test('SC-998: off-script talk, and a short line, are never marked', () => {
  const words = speak([
    'Thanks for watching.', 'Thanks for watching.',   // a short line shares a few words, not enough
    'We are going to be late I think.',               // shares only "we are going to"
    'We are going to be late I think.',
  ]);
  assert.deepEqual(retakeMarks({ scriptText: SCRIPT, verbatimWords: words }), []);
  assert.deepEqual(retakeMarks({ scriptText: '', verbatimWords: words }), []);
});

const TOSS = [
  'Today we are going to talk about serving well.',
  'The toss is the most important part of the serve.',
  'Practice it every single day.',
].join('\n');

test('SC-998: off-script chatter sharing a line\'s five opening words is kept (review: criterion 3)', () => {
  const words = speak([
    'okay so today we are going to be late.',
    'Today we are going to talk about serving well.',
    'The toss is the most important part of the serve.',
    'Practice it every single day.',
  ]);
  assert.deepEqual(retakeMarks({ scriptText: TOSS, verbatimWords: words }), []);
});

test('SC-998: a restart after a full read never makes the good read look abandoned, even when the next line shares its words (review)', () => {
  const script = 'The toss is the most important part of the serve.\nPractice the most important part of the serve every day.';
  const words = speak([
    'The toss is the most important part of the serve.',  // good full read
    'The toss is the most',                               // abandoned restart
    'Practice the most important part of the serve every day.',
  ]);
  assert.deepEqual(retakeMarks({ scriptText: script, verbatimWords: words }), [], 'nothing is cut: when unsure, keep the speech');
});

test('SC-998: a script line\'s words inside another line\'s read are not a second take (review round 2, probe 1)', () => {
  const script = 'The toss is the most important part.\nRemember that the toss is the most important part of all.';
  const words = speak([
    'The toss is the most important part.',
    'Remember that the toss is the most important part of all.',
  ]);
  assert.deepEqual(retakeMarks({ scriptText: script, verbatimWords: words }), [], 'each line read once: no marks');
});

test('SC-998: the same two lines in the opposite order are not cut either (review round 2, probe 2)', () => {
  const script = 'The toss is the most important part.\nRemember that the toss is the most important part of all.';
  const words = speak([
    'Remember that the toss is the most important part of all.',
    'The toss is the most important part.',
  ]);
  assert.deepEqual(retakeMarks({ scriptText: script, verbatimWords: words }), [], 'each line read once: no marks');
});

test('SC-998: a line never read in full keeps its last take and marks the earlier ones', () => {
  const words = speak([
    'We are going to talk about',
    'We are going to talk about growing',
  ]);
  const marks = retakeMarks({ scriptText: SCRIPT, verbatimWords: words });
  assert.equal(marks.length, 1);
  assert.equal(marks[0].end, words[5].end);
});

test('SC-998: a take of a different line inside an abandoned take is kept', () => {
  const words = speak([
    'We are going to talk',
    'Welcome to the show today friends.',
    'We are going to talk about growing tomatoes in small gardens.',
  ]);
  const marks = retakeMarks({ scriptText: SCRIPT, verbatimWords: words });
  assert.equal(marks.length, 1);
  assert.equal(marks[0].end, words[4].end, 'ends at its own last word, before the other line');
});

test('SC-998: two script lines opening with the same words cannot be told apart, so neither is marked', () => {
  const script = 'We are going to talk about tomatoes today.\nWe are going to talk about peppers tomorrow.';
  const words = speak(['We are going to talk', 'We are going to talk about tomatoes today.']);
  assert.deepEqual(retakeMarks({ scriptText: script, verbatimWords: words }), []);
});

test('SC-998: fillers in the speech do not hide a take', () => {
  const words = speak(['We are going um to talk', 'We are going to talk about growing tomatoes in small gardens.']);
  assert.equal(retakeMarks({ scriptText: SCRIPT, verbatimWords: words }).length, 1);
});

test('SC-998: findCutMarks takes retakes as one more input — one kind per second, and the version says so', () => {
  const words = speak(['We are going um to talk', 'We are going to talk about growing tomatoes in small gardens.']);
  const retakes = retakeMarks({ scriptText: SCRIPT, verbatimWords: words });
  const plain = findCutMarks({ cleanWords: words, verbatimWords: words, silences: [], durationS: 30 });
  assert.equal(plain.rulesVersion, RULES_VERSION);
  assert.equal(findCutMarks({ cleanWords: words, verbatimWords: words, silences: [], durationS: 30, retakes: null }).rulesVersion, RULES_VERSION);
  const found = findCutMarks({ cleanWords: words, verbatimWords: words, silences: [], durationS: 30, retakes });
  assert.equal(found.rulesVersion, `${RULES_VERSION}+script`);
  assert.equal(found.marks.length, 1);
  assert.equal(found.marks[0].kind, 'retake');
  assert.equal(found.marks[0].line, SCRIPT.split('\n')[1]);
  assert.equal(found.cutS, found.marks[0].end - found.marks[0].start);
  assert.ok(marksOrError(found.marks).ok, 'the store accepts what the rules produce');
  assert.equal(rulesVersionFor('tight', true), `${RULES_VERSION}+tight+script`);
});

const RECAP_SCRIPT = 'The toss is the most important part of the serve.\nPractice it every single day.';

test('SC-998 round 4: a mis-heard first word on line 2 does not turn line 1\'s only read into a retake (probe 1)', () => {
  const script = 'The toss is the most important part.\nRemember that the toss is the most important part of all.';
  const words = speak(['The toss is the most important part.', 'Remembered that the toss is the most important part of all.']);
  assert.deepEqual(retakeMarks({ scriptText: script, verbatimWords: words }), []);
});

test('SC-998 round 4: an off-script recap of a line read in full does not cut the real read (probe 2)', () => {
  const words = speak([
    'The toss is the most important part of the serve.',
    'Practice it every single day.',
    'So remember the toss is the most important part of the serve.',
  ]);
  assert.deepEqual(retakeMarks({ scriptText: RECAP_SCRIPT, verbatimWords: words }), []);
});

test('SC-998 round 4: nor does the cut run on over a short script line in between (probe 3)', () => {
  const script = `${RECAP_SCRIPT}\nOkay now watch.`;
  const words = speak([
    'The toss is the most important part of the serve.',
    'Okay now watch.',
    'Practice it every single day.',
    'So remember the toss is the most important part of the serve.',
  ]);
  assert.deepEqual(retakeMarks({ scriptText: script, verbatimWords: words }), []);
});

test('SC-998 round 4: a line read twice in full keeps both reads (Dane trims by hand)', () => {
  const words = speak(['Welcome to the show today friends.', 'Welcome to the show today friends.']);
  assert.deepEqual(retakeMarks({ scriptText: SCRIPT, verbatimWords: words }), []);
});

test('SC-998 option A: a misheard last word ("serves") plus a later recap does not cut the real read', () => {
  const words = speak([
    'The toss is the most important part of the serves.',
    'Practice it every single day.',
    'So remember the toss is the most important part of the serve.',
  ]);
  assert.deepEqual(retakeMarks({ scriptText: RECAP_SCRIPT, verbatimWords: words }), []);
});

test('SC-998 option A: an abandoned try whose restart comes a minute later is not cut', () => {
  const first = speak(['We are going to talk']);
  const later = speak(['We are going to talk about growing tomatoes in small gardens.'], 60);
  assert.deepEqual(retakeMarks({ scriptText: SCRIPT, verbatimWords: [...first, ...later] }), []);
});

test('SC-998 option A: an abandoned try restarted right away is still cut', () => {
  const first = speak(['We are going to talk']);
  const later = speak(['We are going to talk about growing tomatoes in small gardens.'], 3);
  assert.equal(retakeMarks({ scriptText: SCRIPT, verbatimWords: [...first, ...later] }).length, 1);
});

test('SC-998 option A: a full read with a misheard last word, re-read straight after, is not called abandoned', () => {
  const words = [
    ...speak(['The toss is the most important part of the serves.']),
    ...speak(['The toss is the most important part of the serve.'], 6),
  ];
  assert.deepEqual(retakeMarks({ scriptText: RECAP_SCRIPT, verbatimWords: words }), []);
});
