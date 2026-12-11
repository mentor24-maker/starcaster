'use strict';

/**
 * The list of decisions a hand-made video edit is, and the rules it is checked
 * against (SC-966). Pure: no database, so the website (on save) and the Mac
 * Mini (before a render) call the same function. The format is described in
 * docs/STUDIO.md.
 *
 *   { name, formatVersion, items: [
 *       { type: 'clip', source_id, in_s, out_s,
 *         overlays?: [{ text, start_s, end_s, position }] },
 *       { type: 'title_card', text, seconds } ] }
 *
 * `in_s` / `out_s` are seconds into the recording. An overlay's `start_s` /
 * `end_s` are seconds from the START OF THE CLIP as it plays.
 *
 * A field this version does not know is refused. A later slice that adds one
 * raises FORMAT_VERSION; older edits stay valid because the new field is
 * optional for them.
 */

const crypto = require('node:crypto');

const FORMAT_VERSION = 1;
const OVERLAY_POSITIONS = ['top', 'middle', 'bottom'];
const MAX_NAME = 200;
const MAX_TEXT = 500;
const MAX_ITEMS = 500;
const MAX_OVERLAYS = 50;
const MAX_CARD_SECONDS = 600;
/** Rounding slack, in seconds, when comparing against a length. */
const SLACK = 0.001;

const EDIT_KEYS = ['name', 'formatVersion', 'items'];
const CLIP_KEYS = ['type', 'source_id', 'in_s', 'out_s', 'overlays'];
const CARD_KEYS = ['type', 'text', 'seconds'];
const OVERLAY_KEYS = ['text', 'start_s', 'end_s', 'position'];

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isSeconds = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const refuse = (error) => ({ ok: false, status: 400, error });

function unknownKey(value, allowed) {
  return Object.keys(value).find((key) => !allowed.includes(key));
}

function textProblem(value, max) {
  if (typeof value !== 'string' || !value.trim()) return 'needs some text';
  if (value.length > max) return `is longer than ${max} characters`;
  return '';
}

function overlayProblem(overlay, clipLength) {
  if (!isObject(overlay)) return 'must be { text, start_s, end_s, position }';
  const extra = unknownKey(overlay, OVERLAY_KEYS);
  if (extra) return `has a field this format does not know: ${extra}`;
  const text = textProblem(overlay.text, MAX_TEXT);
  if (text) return text;
  if (!isSeconds(overlay.start_s) || !isSeconds(overlay.end_s)) return 'needs a start and an end in seconds';
  if (overlay.start_s >= overlay.end_s) return `starts (${overlay.start_s} s) at or after it ends (${overlay.end_s} s)`;
  if (overlay.end_s > clipLength + SLACK) {
    return `ends at ${overlay.end_s} s, after the clip does (it plays for ${Number(clipLength.toFixed(3))} s)`;
  }
  if (!OVERLAY_POSITIONS.includes(overlay.position)) return `needs a position: ${OVERLAY_POSITIONS.join(', ')}`;
  return '';
}

/** The shape alone: everything that can be judged without the recordings. */
function checkShape(edit) {
  if (!isObject(edit)) return refuse('A hand-made edit must be { name, items }');
  const extra = unknownKey(edit, EDIT_KEYS);
  if (extra) return refuse(`The edit has a field this format does not know: ${extra}`);
  const version = edit.formatVersion === undefined ? FORMAT_VERSION : edit.formatVersion;
  if (!Number.isInteger(version) || version < 1 || version > FORMAT_VERSION) {
    return refuse(`formatVersion ${JSON.stringify(version)} is not one this copy reads (1 to ${FORMAT_VERSION})`);
  }
  const name = textProblem(edit.name, MAX_NAME);
  if (name) return refuse(`The edit's name ${name}`);
  if (!Array.isArray(edit.items) || !edit.items.length) return refuse('An edit needs at least one clip or title card');
  if (edit.items.length > MAX_ITEMS) return refuse(`An edit holds at most ${MAX_ITEMS} items (got ${edit.items.length})`);

  for (let i = 0; i < edit.items.length; i += 1) {
    const item = edit.items[i];
    const at = `Item ${i + 1}`;
    if (!isObject(item) || !['clip', 'title_card'].includes(item.type)) {
      return refuse(`${at}: type must be clip or title_card`);
    }
    const label = `${at} (${item.type === 'clip' ? 'clip' : 'title card'})`;
    const unknown = unknownKey(item, item.type === 'clip' ? CLIP_KEYS : CARD_KEYS);
    if (unknown) return refuse(`${label}: has a field this format does not know: ${unknown}`);

    if (item.type === 'title_card') {
      const text = textProblem(item.text, MAX_TEXT);
      if (text) return refuse(`${label}: ${text}`);
      if (!isSeconds(item.seconds) || item.seconds <= 0 || item.seconds > MAX_CARD_SECONDS) {
        return refuse(`${label}: seconds must be more than 0 and at most ${MAX_CARD_SECONDS}`);
      }
      continue;
    }

    if (typeof item.source_id !== 'string' || !item.source_id.trim()) return refuse(`${label}: names no recording`);
    if (!isSeconds(item.in_s) || !isSeconds(item.out_s)) return refuse(`${label}: in and out must be numbers of seconds`);
    if (item.in_s >= item.out_s) {
      return refuse(`${label}: its in point (${item.in_s} s) must be before its out point (${item.out_s} s)`);
    }
    if (item.overlays === undefined) continue;
    if (!Array.isArray(item.overlays) || item.overlays.length > MAX_OVERLAYS) {
      return refuse(`${label}: overlays must be a list of at most ${MAX_OVERLAYS}`);
    }
    for (let j = 0; j < item.overlays.length; j += 1) {
      const problem = overlayProblem(item.overlays[j], item.out_s - item.in_s);
      if (problem) return refuse(`${label}, text overlay ${j + 1}: ${problem}`);
    }
  }
  return { ok: true, value: { name: edit.name, formatVersion: version, items: edit.items } };
}

/** The recordings an edit's clips use, each once. Call after checkShape. */
function sourceIdsOf(items) {
  return [...new Set(items.filter((item) => item.type === 'clip').map((item) => item.source_id))];
}

/**
 * The whole check. `recordings` is a Map from recording id to
 * `{ projectId, durationS }`, holding every one of them that could be found.
 *
 * @returns {{ ok: true, value: { name, formatVersion, items } } | { ok: false, status: 400, error }}
 */
function checkHandEdit(edit, { projectId, recordings } = {}) {
  const shape = checkShape(edit);
  if (!shape.ok) return shape;
  if (!projectId) return refuse('No active project');
  for (let i = 0; i < shape.value.items.length; i += 1) {
    const item = shape.value.items[i];
    if (item.type !== 'clip') continue;
    const label = `Item ${i + 1} (clip)`;
    const recording = recordings && recordings.get(item.source_id);
    if (!recording || recording.projectId !== projectId) {
      return refuse(`${label}: its recording does not exist in this project`);
    }
    const length = recording.durationS;
    if (typeof length !== 'number' || !(length > 0)) {
      return refuse(`${label}: the length of its recording is not known yet, so its out point cannot be checked`);
    }
    if (item.out_s > length + SLACK) {
      return refuse(`${label}: its out point (${item.out_s} s) is past the end of the recording (${length} s)`);
    }
  }
  return shape;
}

/** The same value whatever order its keys come back from the database in. */
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
}

/** What a render was made from: two lists with one fingerprint make one video. The name is not in it. */
function listFingerprint(items) {
  return crypto.createHash('sha256').update(JSON.stringify(stable(items || []))).digest('hex').slice(0, 16);
}

/** A render that started from a list the edit no longer holds. */
function renderOutOfDate(listHash, items) {
  return Boolean(listHash) && listHash !== listFingerprint(items);
}

module.exports = {
  FORMAT_VERSION, OVERLAY_POSITIONS, checkShape, checkHandEdit, sourceIdsOf, listFingerprint, renderOutOfDate,
};
