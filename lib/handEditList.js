'use strict';

/**
 * The list of decisions a hand-made video edit is, and the rules it is checked
 * against (SC-966). Pure: no database, so the website (on save) and the Mac
 * Mini (before a render) call the same function. The format is described in
 * docs/STUDIO.md.
 *
 *   { name, formatVersion, items: [
 *       { type: 'clip', source_id, in_s, out_s,
 *         overlays?: [{ text, start_s, end_s, position }],
 *         broll?: [{ source_id, in_s, start_s, end_s, crop?, label? }],
 *         crop?: { x, y, w, h },
 *         green_screen?: { backdrop_id, strength? } },
 *       { type: 'title_card', text, seconds },
 *       { type: 'music', track_id } ] }
 *
 * `in_s` / `out_s` are seconds into the recording. An overlay's `start_s` /
 * `end_s` are seconds from the START OF THE CLIP as it plays. A b-roll
 * stretch is the same: `start_s` / `end_s` on the clip's clock, and `in_s`
 * the second of ITS recording it begins at; it plays for `end_s - start_s`.
 * `music` (SC-977) is at most one entry, anywhere in the list, naming a track
 * on the music shelf by id. It is an entry rather than a column so saving it
 * needs no database change.
 *
 * `crop` (SC-992, format 2) is which part of a recording's picture to show, as
 * fractions (0 to 1) of that picture, so one crop fits every recording of the
 * same shape.
 *
 * A b-roll `label` (SC-995) is a name for the row, at most 80 characters, so
 * the person editing can say which cutaway they mean. The render ignores it.
 * It rides on format 2, which SC-992 raised; it is optional, so older edits
 * stay valid.
 *
 * A field this version does not know is refused. A later slice that adds one
 * raises FORMAT_VERSION; older edits stay valid because the new field is
 * optional for them.
 */

const crypto = require('node:crypto');

const FORMAT_VERSION = 2;
const OVERLAY_POSITIONS = ['top', 'middle', 'bottom'];
const MAX_NAME = 200;
const MAX_TEXT = 500;
const MAX_ITEMS = 500;
const MAX_OVERLAYS = 50;
const MAX_CARD_SECONDS = 600;
/** Rounding slack, in seconds, when comparing against a length. */
const SLACK = 0.001;

const EDIT_KEYS = ['name', 'formatVersion', 'items'];
const CLIP_KEYS = ['type', 'source_id', 'in_s', 'out_s', 'overlays', 'broll', 'green_screen', 'crop'];
const CROP_KEYS = ['x', 'y', 'w', 'h'];
const GREEN_KEYS = ['backdrop_id', 'strength'];
/** The key strength when none is saved: 0 keeps only the exact green, 1 takes a wide range of greens. */
const DEFAULT_STRENGTH = 0.7;
const MUSIC_KEYS = ['type', 'track_id'];
const BROLL_KEYS = ['source_id', 'in_s', 'start_s', 'end_s', 'crop', 'label'];
const MAX_LABEL = 80;
const MAX_BROLL = 50;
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

function cropProblem(crop) {
  if (!isObject(crop)) return 'must be { x, y, w, h }';
  const extra = unknownKey(crop, CROP_KEYS);
  if (extra) return `has a field this format does not know: ${extra}`;
  const isFraction = (v) => typeof v === 'number' && Number.isFinite(v);
  if (!CROP_KEYS.every((k) => isFraction(crop[k]))) return 'needs x, y, w and h as numbers';
  if (crop.x < 0 || crop.y < 0) return 'starts outside the picture';
  if (!(crop.w > 0) || !(crop.h > 0)) return 'needs a width and a height above 0';
  if (crop.x + crop.w > 1 + 1e-9 || crop.y + crop.h > 1 + 1e-9) return 'reaches past the edge of the picture';
  return '';
}

function brollProblem(piece, clipLength) {
  if (!isObject(piece)) return 'must be { source_id, in_s, start_s, end_s }';
  const extra = unknownKey(piece, BROLL_KEYS);
  if (extra) return `has a field this format does not know: ${extra}`;
  if (typeof piece.source_id !== 'string' || !piece.source_id.trim()) return 'names no recording';
  if (!isSeconds(piece.in_s) || !isSeconds(piece.start_s) || !isSeconds(piece.end_s)) {
    return 'needs its in point, a start and an end in seconds';
  }
  if (piece.crop !== undefined) {
    const crop = cropProblem(piece.crop);
    if (crop) return `crop ${crop}`;
  }
  if (piece.label !== undefined) {
    if (typeof piece.label !== 'string') return 'label must be text';
    const trimmed = piece.label.trim();
    if (trimmed.length > MAX_LABEL) return `label is ${trimmed.length} characters; the most it can be is ${MAX_LABEL}`;
  }
  if (piece.start_s >= piece.end_s) return `starts (${piece.start_s} s) at or after it ends (${piece.end_s} s)`;
  if (piece.end_s > clipLength + SLACK) {
    return `ends at ${piece.end_s} s, after the clip does (it plays for ${Number(clipLength.toFixed(3))} s)`;
  }
  return '';
}

function greenScreenProblem(green) {
  if (!isObject(green)) return 'must be { backdrop_id, strength? }';
  const extra = unknownKey(green, GREEN_KEYS);
  if (extra) return `has a field this format does not know: ${extra}`;
  if (typeof green.backdrop_id !== 'string' || !green.backdrop_id.trim()) return 'names no backdrop';
  if (green.strength !== undefined && !(typeof green.strength === 'number' && green.strength >= 0 && green.strength <= 1)) {
    return 'strength must be a number from 0 to 1';
  }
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
    if (!isObject(item) || !['clip', 'title_card', 'music'].includes(item.type)) {
      return refuse(`${at}: type must be clip, title_card or music`);
    }
    const label = `${at} (${{ clip: 'clip', title_card: 'title card', music: 'music' }[item.type]})`;
    const keys = { clip: CLIP_KEYS, title_card: CARD_KEYS, music: MUSIC_KEYS }[item.type];
    const unknown = unknownKey(item, keys);
    if (unknown) return refuse(`${label}: has a field this format does not know: ${unknown}`);

    if (item.type === 'music') {
      if (typeof item.track_id !== 'string' || !item.track_id.trim()) return refuse(`${label}: names no track`);
      if (edit.items.findIndex((x) => isObject(x) && x.type === 'music') !== i) {
        return refuse(`${label}: an edit has one music track; this is a second`);
      }
      continue;
    }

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
    if (item.overlays !== undefined) {
      if (!Array.isArray(item.overlays) || item.overlays.length > MAX_OVERLAYS) {
        return refuse(`${label}: overlays must be a list of at most ${MAX_OVERLAYS}`);
      }
      for (let j = 0; j < item.overlays.length; j += 1) {
        const problem = overlayProblem(item.overlays[j], item.out_s - item.in_s);
        if (problem) return refuse(`${label}, text overlay ${j + 1}: ${problem}`);
      }
    }
    if (item.crop !== undefined) {
      const problem = cropProblem(item.crop);
      if (problem) return refuse(`${label}, crop: ${problem}`);
    }
    if (item.green_screen !== undefined) {
      const problem = greenScreenProblem(item.green_screen);
      if (problem) return refuse(`${label}, green screen: ${problem}`);
    }
    if (item.broll !== undefined) {
      if (!Array.isArray(item.broll) || item.broll.length > MAX_BROLL) {
        return refuse(`${label}: broll must be a list of at most ${MAX_BROLL}`);
      }
      const stretches = [];
      for (let j = 0; j < item.broll.length; j += 1) {
        const problem = brollProblem(item.broll[j], item.out_s - item.in_s);
        if (problem) return refuse(`${label}, b-roll ${j + 1}: ${problem}`);
        const piece = item.broll[j];
        const clash = stretches.findIndex((o) => piece.start_s < o.end_s && o.start_s < piece.end_s);
        if (clash >= 0) {
          return refuse(`${label}, b-roll ${j + 1}: overlaps b-roll ${clash + 1} (${piece.start_s} to ${piece.end_s} s against ${stretches[clash].start_s} to ${stretches[clash].end_s} s)`);
        }
        stretches.push(piece);
      }
    }
  }
  if (!edit.items.some((x) => x.type !== 'music')) return refuse('An edit needs at least one clip or title card');
  return { ok: true, value: { name: edit.name, formatVersion: version, items: edit.items.map(trimLabels) } };
}

/** The recordings an edit's clips use, each once. Call after checkShape. */
function sourceIdsOf(items) {
  return [...new Set(items.filter((item) => item.type === 'clip')
    .flatMap((item) => [item.source_id, ...(item.broll || []).map((b) => b.source_id)]))];
}

/** The backdrop ids the clips use, each once. */
function backdropIdsOf(items) {
  return [...new Set((items || []).filter((x) => x && x.type === 'clip' && x.green_screen).map((x) => x.green_screen.backdrop_id))];
}

/** The track id of the edit's music entry, or ''. */
function musicTrackOf(items) {
  const found = (items || []).find((item) => item && item.type === 'music');
  return found ? String(found.track_id) : '';
}

/**
 * The whole check. `recordings` is a Map from recording id to
 * `{ projectId, durationS }`, holding every one of them that could be found.
 *
 * @returns {{ ok: true, value: { name, formatVersion, items } } | { ok: false, status: 400, error }}
 */
function checkHandEdit(edit, { projectId, recordings, shelf, backdrops } = {}) {
  const shape = checkShape(edit);
  if (!shape.ok) return shape;
  if (!projectId) return refuse('No active project');
  const trackId = musicTrackOf(shape.value.items);
  if (trackId) {
    const tracks = (shelf || require('./studioMusicShelf.js').loadShelf()).tracks || [];
    if (!tracks.some((t) => t && t.id === trackId)) {
      return refuse(`The music track "${trackId}" is not on the music shelf`);
    }
  }
  for (let i = 0; i < shape.value.items.length; i += 1) {
    const item = shape.value.items[i];
    if (item.type !== 'clip') continue;
    const label = `Item ${i + 1} (clip)`;
    if (item.green_screen) {
      const known = (backdrops || require('./studioBackdropShelf.js').loadShelf()).backdrops || [];
      if (!known.some((b) => b && b.id === item.green_screen.backdrop_id)) {
        return refuse(`${label}, green screen: the backdrop "${item.green_screen.backdrop_id}" is not on the backdrop shelf`);
      }
    }
    for (let j = 0; j < (item.broll || []).length; j += 1) {
      const piece = item.broll[j];
      const found = recordings && recordings.get(piece.source_id);
      if (!found || found.projectId !== projectId) {
        return refuse(`${label}, b-roll ${j + 1}: its recording does not exist in this project`);
      }
      if (typeof found.durationS !== 'number' || !(found.durationS > 0)) {
        return refuse(`${label}, b-roll ${j + 1}: the length of its recording is not known yet, so it cannot be checked`);
      }
      const reaches = piece.in_s + (piece.end_s - piece.start_s);
      if (reaches > found.durationS + SLACK) {
        return refuse(`${label}, b-roll ${j + 1}: it would play to ${Number(reaches.toFixed(3))} s of its recording, which is only ${found.durationS} s long`);
      }
    }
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

/** A b-roll label is stored trimmed and dropped when empty, so "  " is no name at all. */
function trimLabels(item) {
  if (!item || !Array.isArray(item.broll)) return item;
  return {
    ...item,
    broll: item.broll.map((piece) => {
      if (typeof piece.label !== 'string') return piece;
      const { label, ...rest } = piece;
      return label.trim() ? { ...rest, label: label.trim() } : rest;
    }),
  };
}

/** Names are not part of what a render looks like: leave them out of the fingerprint. */
function withoutLabels(items) {
  return (items || []).map((item) => {
    if (!item || !Array.isArray(item.broll)) return item;
    return { ...item, broll: item.broll.map((piece) => { const { label, ...rest } = piece || {}; return rest; }) };
  });
}

/** The same value whatever order its keys come back from the database in. */
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
}

/** What a render was made from: two lists with one fingerprint make one video. The name is not in it. */
function listFingerprint(items) {
  return crypto.createHash('sha256').update(JSON.stringify(stable(withoutLabels(items)))).digest('hex').slice(0, 16);
}

/** A render that started from a list the edit no longer holds. */
function renderOutOfDate(listHash, items) {
  return Boolean(listHash) && listHash !== listFingerprint(items);
}

module.exports = {
  FORMAT_VERSION, DEFAULT_STRENGTH, OVERLAY_POSITIONS, backdropIdsOf, checkShape, checkHandEdit, sourceIdsOf, musicTrackOf, listFingerprint, renderOutOfDate,
};
