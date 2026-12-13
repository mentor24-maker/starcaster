'use strict';

/**
 * Assets › Footage › Rough cuts — the view Dane approves, skips or sends back
 * from (Reel Spinner 4c, SC-835). Pure: routes/studioRoughCuts.js reads the
 * rows and hands them here, so every rule below is tested without a database.
 *
 * WHICH EDITS ARE SHOWN, AND UNDER WHICH COUNT. Four groups, each a filter on
 * the screen:
 *
 *   waiting    review                      — his turn
 *   approved   approved and every step after it (finished, uploading,
 *              on_youtube) — he said yes; the Mini moving it on does not
 *              take it out of the count he made
 *   skipped    skipped
 *   sent_back  sent_back
 *
 * Edits still being made (draft, rendering) are not shown, but they are
 * COUNTED, so an empty screen can say "the Mac Mini is making 3" rather than
 * "has not made any" (CLAUDE.md landmine 17). A failed edit is neither: it has
 * no rough cut to watch — EXCEPT one YouTube refused to take (Reel Spinner 6c,
 * its `error` starts with UPLOAD_PROBLEM_PREFIX). He approved that one, so it
 * stays under Approved with YouTube's reason, rather than vanishing.
 *
 * ON YOUTUBE. An uploaded edit carries `youtubeUrl`: its page in YouTube
 * Studio, where Dane makes the Private video public.
 *
 * TIME SAVED. A full edit is the whole recording minus the cuts, so what it
 * saves is the recording's length minus what it keeps. A short is cut from a
 * stretch of the recording around its moment; the row keeps only the ranges,
 * so the stretch is read as first-kept to last-kept and what it saves is the
 * gaps inside that. The Mini's own figure (editList.js savedS) is the same
 * gaps; it can differ only by a lead-in trimmed at the very edge.
 *
 * MUSIC. Each cut's track is stored as an id (video_edits.music_track,
 * SC-837) and shown read-only in words via lib/studioMusicShelf.js. A shelf
 * that could not be read says so, rather than showing every cut as having no
 * music (landmine 17).
 */

const { driveUrlFor, fileNameOf } = require('./studioFootage');
const { COPY_PROBLEM_PREFIX, isUploadProblem } = require('./videoEditsStore');
const { trackLabel } = require('./studioMusicShelf');

const GROUPS = ['waiting', 'approved', 'skipped', 'sent_back'];

const GROUP_OF = {
  review: 'waiting',
  approved: 'approved',
  finished: 'approved',
  uploading: 'approved',
  on_youtube: 'approved',
  skipped: 'skipped',
  sent_back: 'sent_back',
};

/** Being made: counted for the empty state, never shown. */
const MAKING = ['draft', 'rendering'];

/** Where Dane makes a video public: the video's page in YouTube Studio. '' when there is none. */
function youtubeStudioUrl(videoId) {
  const id = String(videoId == null ? '' : videoId).trim();
  return id ? `https://studio.youtube.com/video/${encodeURIComponent(id)}/edit` : '';
}

/** A failed edit YouTube refused: shown under Approved, with the reason. */
function uploadRefused(edit) {
  return isUploadProblem(edit);
}

function round(n) {
  return Math.round(n * 10) / 10;
}

function keptSeconds(ranges) {
  let total = 0;
  for (const r of Array.isArray(ranges) ? ranges : []) {
    const start = Number(r?.start_s);
    const end = Number(r?.end_s);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) total += end - start;
  }
  return total;
}

/** Seconds saved, or null when it cannot be told (a full edit of a recording whose length is unknown). */
function savedSeconds(edit, source) {
  const ranges = Array.isArray(edit.keepRanges) ? edit.keepRanges : [];
  const kept = keptSeconds(ranges);
  if (edit.kind === 'full') {
    const length = Number(source?.durationS);
    if (!Number.isFinite(length) || length <= 0) return null;
    return round(Math.max(0, length - kept));
  }
  if (!ranges.length) return null;
  const span = Number(ranges[ranges.length - 1].end_s) - Number(ranges[0].start_s);
  if (!Number.isFinite(span)) return null;
  return round(Math.max(0, span - kept));
}

function recordingName(source) {
  if (!source) return 'A recording that could not be read';
  return fileNameOf(source) || `Recording ${String(source.id).slice(0, 8)}`;
}

/** The moment a short was cut from, or null (a full edit, or moments not read). */
function momentOf(edit, momentsBySource) {
  if (edit.kind !== 'short' || !Number.isInteger(edit.momentIndex)) return null;
  const row = momentsBySource?.[String(edit.sourceId).toLowerCase()];
  const moment = row && Array.isArray(row.moments) ? row.moments[edit.momentIndex] : null;
  if (!moment) return null;
  return {
    startS: Number(moment.start_s) || 0,
    endS: Number(moment.end_s) || 0,
    score: Number(moment.score) || 0,
    reasons: Array.isArray(moment.reasons) ? moment.reasons.map(String) : [],
    quote: String(moment.quote || ''),
  };
}

/** When the recording was made, for "newest recording first". */
function recordingTime(source) {
  const at = Date.parse(source?.recordedAt || source?.createdAt || '');
  return Number.isFinite(at) ? at : 0;
}

/** A cut's track in words, read-only. */
function musicOf(edit, shelf) {
  const id = typeof edit.musicTrack === 'string' ? edit.musicTrack.trim() : '';
  if (!id) return { trackId: '', label: 'No music picked' };
  if (!shelf) return { trackId: id, label: `Track "${id}" (the music shelf could not be read)` };
  return { trackId: id, label: trackLabel(shelf, id) };
}

function isCopyProblem(error) {
  return typeof error === 'string' && error.startsWith(COPY_PROBLEM_PREFIX);
}

/**
 * The YouTube text on the card (Reel Spinner 6a, SC-839), and what the card
 * says while it is not written: the Mini's own reason when it left one, else
 * that it is on its way (landmine 17 — an empty box must say why).
 */
function youtubeOf(edit) {
  const title = typeof edit.youtubeTitle === 'string' ? edit.youtubeTitle : '';
  const description = typeof edit.youtubeDescription === 'string' ? edit.youtubeDescription : '';
  const tags = Array.isArray(edit.youtubeTags) ? edit.youtubeTags.map(String) : [];
  let missing = '';
  if (!title || !description || !tags.length) {
    missing = isCopyProblem(edit.error)
      ? edit.error
      : 'YouTube text not written yet: the Mac Mini writes it within a few minutes of a rough cut being made.';
  }
  return { title, description, tags, missing };
}

/**
 * The "Start at" box on a full edit waiting for review (SC-987), and what the
 * card says about the last request: waiting for the Mac Mini, done (with where
 * it really starts), or refused with the Mini's reason. `opensAtS` is where the
 * cut opens now, so the box can say what it must be later than.
 */
function startAtOf(edit, request) {
  const ranges = Array.isArray(edit.keepRanges) ? edit.keepRanges : [];
  const canSet = edit.kind === 'full' && edit.status === 'review' && ranges.length > 0;
  let last = null;
  if (request) {
    if (!request.appliedAt) last = { state: 'waiting', startS: request.startS, snappedS: null, reason: '' };
    else if (request.error) last = { state: 'refused', startS: request.startS, snappedS: null, reason: request.error };
    else last = { state: 'done', startS: request.startS, snappedS: request.snappedStartS, reason: '' };
  }
  return {
    canSet,
    opensAtS: ranges.length ? round(Number(ranges[0].start_s)) : null,
    endsAtS: ranges.length ? round(Number(ranges[ranges.length - 1].end_s)) : null,
    last,
  };
}

/**
 * The sound a rough cut SHOULD now use when its recording's line-up chooses
 * the other recording's (SC-1002), or null when it already uses it or no
 * line-up changes anything. One rule, read by the card and by the Mac Mini, so
 * the button is never offered for a change the Mini would not make. It mirrors
 * workers/studio/editList.js soundSource: a done pair with an offset, whose
 * chosen sound is the OTHER recording. `pairs` are the recording's own pairs
 * (rowToPair shape); like the rough-cut job, the first done one counts.
 * @returns {{ fromId: string, toId: string }|null}
 */
function cleanerSoundFor(edit, pairs) {
  const id = String(edit?.sourceId || '').toLowerCase();
  if (!id) return null;
  const pair = (pairs || []).find((p) => p.status === 'done'
    && [p.sourceAId, p.sourceBId].some((s) => String(s || '').toLowerCase() === id));
  if (!pair || typeof pair.offsetS !== 'number' || !Number.isFinite(pair.offsetS)) return null;
  const a = String(pair.sourceAId || '').toLowerCase();
  const b = String(pair.sourceBId || '').toLowerCase();
  const other = id === a ? b : a;
  const chosen = String(pair.audioSourceId || '').toLowerCase();
  if (!chosen || chosen !== other) return null;
  const current = String(edit.audioSourceId || edit.sourceId || '').toLowerCase();
  if (current === chosen) return null;
  return { fromId: current, toId: chosen };
}

/**
 * The "Re-cut with the cleaner sound" offer on a rough cut waiting for review
 * (SC-1002), and what the card says about the last request.
 */
function soundOf(edit, request, pairs, sourceById) {
  const cleaner = edit.status === 'review' ? cleanerSoundFor(edit, pairs) : null;
  let last = null;
  if (request) {
    if (!request.appliedAt) last = { state: 'waiting', reason: '' };
    else if (request.error) last = { state: 'refused', reason: request.error };
    else last = { state: 'done', reason: '' };
  }
  const name = (sid) => recordingName(sourceById.get(String(sid).toLowerCase()) || null);
  return {
    canRecut: Boolean(cleaner),
    madeWith: cleaner ? name(cleaner.fromId) : '',
    available: cleaner ? name(cleaner.toId) : '',
    last,
  };
}

/**
 * @param {object}   args
 * @param {object[]} args.edits            rows from listEditsByStatus (rowToEdit shape)
 * @param {object[]} args.sources          rows from listSources (rowToSource shape)
 * @param {object}   [args.momentsBySource] { <source id lower-cased>: moments row }
 * @param {object[]} [args.startRequests]  "Start at" rows (lib/videoEditStartRequestsStore.js)
 * @param {object[]} [args.soundRequests]  "Re-cut with the cleaner sound" rows (lib/videoEditSoundRequestsStore.js)
 * @param {object[]} [args.pairs]          every line-up in the project (lib/videoAudioPairsStore.js)
 * @param {object}   [args.shelf]           the music shelf (lib/studioMusicShelf.json); null = could not be read
 */
function roughCutsView({ edits = [], sources = [], momentsBySource = {}, shelf = null, startRequests = [], soundRequests = [], pairs = [] } = {}) {
  const soundByEdit = new Map(soundRequests.map((r) => [String(r.editId).toLowerCase(), r]));
  const requestByEdit = new Map(startRequests.map((r) => [String(r.editId).toLowerCase(), r]));
  const sourceById = new Map(sources.map((s) => [String(s.id).toLowerCase(), s]));
  const counts = { waiting: 0, approved: 0, skipped: 0, sent_back: 0, making: 0 };
  const shown = [];
  for (const edit of edits) {
    if (MAKING.includes(edit.status)) { counts.making += 1; continue; }
    const group = uploadRefused(edit) ? 'approved' : GROUP_OF[edit.status];
    if (!group) continue;
    counts[group] += 1;
    const key = String(edit.sourceId).toLowerCase();
    const source = sourceById.get(key) || null;
    shown.push({
      id: edit.id,
      sourceId: edit.sourceId,
      recordingName: recordingName(source),
      recordedAt: source ? (source.recordedAt || source.createdAt || '') : '',
      recordingLengthS: source && Number.isFinite(Number(source.durationS)) ? Number(source.durationS) : null,
      kind: edit.kind,
      momentIndex: edit.momentIndex,
      status: edit.status,
      group,
      lengthS: round(keptSeconds(edit.keepRanges)),
      savedS: savedSeconds(edit, source),
      moment: momentOf(edit, momentsBySource),
      watchUrl: driveUrlFor(edit.roughCutDriveFileId),
      music: musicOf(edit, shelf),
      daneNote: edit.daneNote || '',
      recutCount: edit.recutCount || 0,
      // Why the Mini handed a send-back back UNCHANGED (Reel Spinner 4d,
      // workers/studio/recutPass.js). Only a cut waiting on him carries one.
      // The Mini's YouTube-text reason lives in the same column and is told
      // apart by its prefix (lib/videoEditsStore.js COPY_PROBLEM_PREFIX).
      recutProblem: edit.status === 'review' && !isCopyProblem(edit.error) ? (edit.error || '') : '',
      youtube: youtubeOf(edit),
      startAt: startAtOf(edit, requestByEdit.get(String(edit.id).toLowerCase())),
      sound: soundOf(edit, soundByEdit.get(String(edit.id).toLowerCase()), pairs, sourceById),
      youtubeUrl: edit.status === 'on_youtube' ? youtubeStudioUrl(edit.youtubeVideoId) : '',
      uploadProblem: uploadRefused(edit) ? edit.error : '',
      updatedAt: edit.updatedAt || '',
      _at: recordingTime(source),
    });
  }
  shown.sort((a, b) => (b._at - a._at)
    || String(a.sourceId).localeCompare(String(b.sourceId))
    || (a.kind === b.kind ? (a.momentIndex ?? 0) - (b.momentIndex ?? 0) : (a.kind === 'full' ? -1 : 1)));
  return { edits: shown.map(({ _at, ...rest }) => rest), counts };
}

module.exports = {
  roughCutsView, cleanerSoundFor, GROUPS, GROUP_OF, MAKING, savedSeconds, keptSeconds, musicOf, youtubeOf, youtubeStudioUrl, uploadRefused,
};
