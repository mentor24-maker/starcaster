'use strict';

/**
 * Hand-made video edits, for the editor screen (SC-966). Dispatched from
 * routes/studio.js.
 *
 *   GET  /api/studio/hand-edits        this project's edits, newest save first
 *   POST /api/studio/hand-edits        create   { name, items, formatVersion? }
 *   GET  /api/studio/hand-edits/music  the music shelf, for the editor's track picker
 *   GET  /api/studio/hand-edits/backdrops  the green-screen backdrops, for the editor's picker
 *   GET  /api/studio/hand-edits/:id    read one
 *   POST /api/studio/hand-edits/:id    save     { name, items, formatVersion? }
 *   GET  /api/studio/hand-edits/:id/renders  where its preview and export have got to
 *   POST /api/studio/hand-edits/:id/renders  ask for one   { kind: 'preview' | 'export' }
 *   POST /api/studio/hand-edits/:id/youtube  send the ready Export to YouTube as Private
 *                                            { title, description?, tags? }
 *
 * What is checked, and the shape of `items`, is lib/handEditList.js.
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const store = require('../lib/videoHandEditsStore');
const labelsStore = require('../lib/videoBrollLabelsStore');
const { stretchKey } = require('../lib/brollLabels');

const LIST_PATH = '/api/studio/hand-edits';
const MUSIC_PATH = '/api/studio/hand-edits/music';
const BACKDROPS_PATH = '/api/studio/hand-edits/backdrops';
const ONE_PATH = /^\/api\/studio\/hand-edits\/([^/]+)$/;
const RENDERS_PATH = /^\/api\/studio\/hand-edits\/([^/]+)\/renders$/;
const YOUTUBE_PATH = /^\/api\/studio\/hand-edits\/([^/]+)\/youtube$/;
const LIST_LIMIT = 500;

/**
 * The proposed cutaway names for these edits, `{ "<recording>@<second>": "words" }`
 * (SC-996). Only names that were read are sent: "nothing readable", a table
 * not yet created or a database that did not answer all mean the Editor shows
 * "Cutaway N", which is the designed fallback, never an error on the list.
 */
async function labelSuggestionsFor(edits, scope) {
  const ids = new Set();
  for (const edit of edits) {
    for (const item of edit.items || []) {
      for (const piece of (item && item.broll) || []) if (piece && piece.source_id) ids.add(piece.source_id);
    }
  }
  if (!ids.size) return {};
  let found;
  try { found = await labelsStore.listLabels([...ids], scope); } catch { return {}; }
  if (!found.ok) return {};
  const out = {};
  for (const l of found.data) if (l.state === 'read' && l.label) out[stretchKey(l.sourceId, l.atS)] = l.label;
  return out;
}

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
  };
}

function sendResult(res, result, what, status = 200) {
  if (result.ok) return sendOk(res, status, result.data);
  return sendErr(res, result.status || 500, result.error || what, {
    code: result.status === 404 ? 'NOT_FOUND' : result.status === 400 ? 'VALIDATION_ERROR' : undefined,
  });
}

/** true when this module answered the request. */
async function handleHandEdits(req, res, pathname, method) {
  const path = String(pathname || '');
  const match = path === MUSIC_PATH || path === BACKDROPS_PATH ? null : path.match(ONE_PATH);
  const renders = path.match(RENDERS_PATH);
  const youtube = path.match(YOUTUBE_PATH);
  if (path !== LIST_PATH && path !== MUSIC_PATH && path !== BACKDROPS_PATH && !match && !renders && !youtube) return false;
  if (youtube && method !== 'POST') {
    sendErr(res, 405, 'Send an export to YouTube with POST', { code: 'METHOD_NOT_ALLOWED' });
    return true;
  }
  if (method !== 'GET' && method !== 'POST') {
    sendErr(res, 405, 'Read an edit with GET, save it with POST', { code: 'METHOD_NOT_ALLOWED' });
    return true;
  }
  const scope = requestScope(req);
  if (!scope.projectId) {
    sendErr(res, 400, 'No active project', { code: 'PROJECT_REQUIRED' });
    return true;
  }
  const id = match ? match[1] : '';

  if (path === MUSIC_PATH) {
    if (method !== 'GET') {
      sendErr(res, 405, 'The music shelf is read with GET', { code: 'METHOD_NOT_ALLOWED' });
      return true;
    }
    const shelf = require('../lib/studioMusicShelf.js').loadShelf();
    sendOk(res, 200, {
      tracks: (shelf.tracks || []).map((t) => ({ id: t.id, title: t.title, artist: t.artist, mood: t.mood, lengthS: t.lengthS })),
    });
    return true;
  }

  if (path === BACKDROPS_PATH) {
    if (method !== 'GET') {
      sendErr(res, 405, 'The backdrop shelf is read with GET', { code: 'METHOD_NOT_ALLOWED' });
      return true;
    }
    const shelf = require('../lib/studioBackdropShelf.js').loadShelf();
    sendOk(res, 200, { backdrops: (shelf.backdrops || []).map((b) => ({ id: b.id, title: b.title, kind: b.kind })) });
    return true;
  }

  if (method === 'GET') {
    if (renders) {
      sendResult(res, await store.getRenders(renders[1], scope), 'Could not read the preview and export');
      return true;
    }
    if (match) {
      sendResult(res, await store.getHandEdit(id, scope), 'Could not read the edit');
      return true;
    }
    const listed = await store.listHandEdits(LIST_LIMIT, scope);
    sendResult(res, listed.ok
      ? {
        ok: true,
        data: {
          edits: listed.data,
          truncated: listed.data.length >= LIST_LIMIT,
          labelSuggestions: await labelSuggestionsFor(listed.data, scope),
        },
      }
      : listed, 'Could not read the edits');
    return true;
  }

  let body;
  try {
    body = (await parseJsonBody(req)) || {};
  } catch (err) {
    sendErr(res, 400, err.message || 'Invalid JSON body', { code: 'VALIDATION_ERROR' });
    return true;
  }
  if (youtube) {
    sendResult(res, await store.requestYoutubeUpload(youtube[1], body, scope), 'The Mac Mini was not asked to send it to YouTube');
    return true;
  }
  if (renders) {
    const asked = await store.requestRender(renders[1], String(body.kind || ''), scope);
    sendResult(res, asked, 'The Mac Mini was not asked');
    return true;
  }
  if (match) sendResult(res, await store.saveHandEdit(id, body, scope), 'The edit was not saved');
  else sendResult(res, await store.createHandEdit(body, scope), 'The edit was not saved', 201);
  return true;
}

module.exports = { handleHandEdits };
