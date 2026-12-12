'use strict';

/**
 * Proposed names for a cutaway, read off the picture (SC-996). Pure: no
 * database, no network, so the website (to show them) and the Mac Mini (to
 * make them) share one set of rules.
 *
 * A proposal belongs to a STRETCH OF A RECORDING, not to a row of an edit:
 * the recording's id plus the whole second the still is taken at (the middle
 * of the stretch the cutaway plays). The same stretch used twice, or in two
 * edits, is therefore read, and paid for, once.
 */

const MAX_WORDS = 5;
const MAX_LABEL = 80;
/** The stored word for "looked, and nothing on screen was readable". */
const NOTHING_READABLE = 'nothing';

const text = (value) => String(value == null ? '' : value).trim();

/** The second of its recording a cutaway's still is taken at: the middle of what plays. */
function stretchSecond(piece) {
  return Math.max(0, Math.round(Number(piece.in_s) + (Number(piece.end_s) - Number(piece.start_s)) / 2));
}

function stretchKey(sourceId, atS) {
  return `${text(sourceId)}@${atS}`;
}

/** `{ sourceId, atS }` from a key, or null. */
function parseStretchKey(key) {
  const m = text(key).match(/^(.+)@(\d+)$/);
  return m ? { sourceId: m[1], atS: Number(m[2]) } : null;
}

/**
 * Every distinct stretch of the edits' cutaways that has no label of Dane's
 * own, as `[{ key, sourceId, atS }]`. A cutaway with a label is left out: his
 * word wins and is never read for.
 */
function unlabelledStretches(items) {
  const seen = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.type !== 'clip' || !Array.isArray(item.broll)) continue;
    for (const piece of item.broll) {
      if (text(piece && piece.label)) continue;
      if (!text(piece && piece.source_id)) continue;
      const atS = stretchSecond(piece);
      if (!Number.isFinite(atS)) continue;
      const key = stretchKey(piece.source_id, atS);
      if (!seen.has(key)) seen.set(key, { key, sourceId: text(piece.source_id), atS });
    }
  }
  return [...seen.values()];
}

/** A label from the model's words: at most five words, 80 characters, no quotes. '' when nothing is left. */
function cleanLabel(raw) {
  const words = text(raw).replace(/["“”`]/g, '').replace(/\s+/g, ' ').split(' ').filter(Boolean).slice(0, MAX_WORDS);
  return words.join(' ').slice(0, MAX_LABEL).trim();
}

const NOTHING_PATTERN = /^(none|nothing|n\/a|no text|no words|no readable text|nothing readable|unreadable)\.?$/i;

/**
 * What the model said, as `{ state: 'read', label }` or `{ state: 'nothing' }`.
 * It is asked for JSON `{"words":"..."}`; a plain-text answer is accepted too.
 */
function readAnswer({ json, text: said } = {}) {
  let raw = '';
  if (json && typeof json === 'object') raw = text(json.words ?? json.label ?? json.title);
  else raw = text(said);
  const label = cleanLabel(raw);
  if (!label || NOTHING_PATTERN.test(label)) return { state: 'nothing' };
  return { state: 'read', label };
}

const SYSTEM = `You name a screen recording's picture for a video editor.
Look at the picture and give the most prominent words on screen: a page title, a big heading, a product or place name.
Answer strict JSON only: {"words":"..."} with at most five words, copied as shown, no quotes.
If nothing on screen is readable as words, answer {"words":""}.`;

const PROMPT = 'What are the most prominent words on screen? Reply {"words":"..."}.';

/** The ffmpeg arguments for one still written to `outPath` (a JPEG), seeking before the input so it is fast. */
function stillArgs(inputPath, atS, outPath) {
  return ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(atS), '-i', inputPath, '-frames:v', '1',
    '-vf', 'scale=960:-2', outPath];
}

module.exports = {
  MAX_WORDS, MAX_LABEL, NOTHING_READABLE, SYSTEM, PROMPT,
  stretchSecond, stretchKey, parseStretchKey, unlabelledStretches, cleanLabel, readAnswer, stillArgs,
};
