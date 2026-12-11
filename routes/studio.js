'use strict';

/**
 * Studio API — what the Footage screen reads (Studio Phase 1 · 8 of 8).
 *
 *   GET /api/studio/footage                    every file, grouped by session
 *       ?lane=iphone&from=<ISO>&to=<ISO>       filters (all optional)
 *   GET /api/studio/sources/:id/thumbnail      the file's picture, from Drive
 *   GET /api/studio/sources/:id/transcript     what was said in it (?words=1
 *                                              adds the per-word timings)
 *   GET /api/studio/sources/:id/cuts           what Reel Spinner would cut from
 *                                              it, against the word-for-word
 *                                              transcript (not_yet if unchecked)
 *   GET /api/studio/search?q=<words>           every recording where those
 *                                              words were said, and when
 *
 *   GET /api/studio/sources/:id/moments        Reel Spinner's scored moments,
 *   POST …/moments/rescore                     and asking for a rescore
 *                                              (routes/studioMoments.js)
 *
 *   POST /api/studio/pairs/:id/sound           Dane's choice of whose sound a
 *                                              pair uses (routes/studioPairs.js)
 *
 *   GET  /api/studio/rough-cuts                the rough cuts, and Dane's
 *   POST …/rough-cuts/:id/review               verdict on each
 *                                              (routes/studioRoughCuts.js)
 *
 *   GET/POST /api/studio/hand-edits[/:id]      edits made by hand in the video
 *                                              editor (routes/studioHandEdits.js)
 *
 *   GET/POST/DELETE /api/studio/teleprompter-scripts[/:id]
 *                                              scripts saved from the Teleprompter
 *                                              (routes/studioTeleprompterScripts.js)
 *
 *   POST /api/studio/sessions/:id/script      tie a recording to the saved script it
 *                                              was read from, or clear it
 *                                              (routes/studioSessionScript.js)
 *
 * Read-only but for the rescore flag, the choice of sound, the verdict on a rough cut
 * and hand-made edits. The pipeline writes the catalog from
 * the Mac Mini (workers/studio/).
 *
 * WHERE THE PICTURES COME FROM. Nothing in the pipeline makes a thumbnail of
 * its own — the proxies it renders live on the Mini's disk, which a serverless
 * function cannot read. Every file it ingests came off Google Drive, though,
 * and Drive draws a preview frame for a video it has processed. So the
 * thumbnail is Drive's, fetched with the server's own Drive credential and
 * passed through; the browser never sees a token. A file Drive has not drawn
 * a preview for yet answers 404 and the screen shows its placeholder.
 *
 * Auth and project scope are decided centrally in routes/index.js.
 */

const { sendOk, sendErr, getUrlObj } = require('./http');
const { listSessions, SCRIPT_LINK_SQL_NOT_RUN } = require('../lib/videoSessionsStore');
const { listSources, getSourceById } = require('../lib/videoSourcesStore');
const { buildFootage, readFilters, buildSearchResults, cutsViewFor } = require('../lib/studioFootage');
const {
  getTranscriptBySource, listTranscriptStates, searchTranscripts, MAX_STATE_IDS,
} = require('../lib/videoTranscriptsStore');
const {
  getCutMarksBySource, listCutMarkStates, MAX_STATE_IDS: MAX_CUT_STATE_IDS,
} = require('../lib/videoCutMarksStore');
const googleDrive = require('../lib/googleDrive');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const { handleMoments } = require('./studioMoments');
const { handleAiPause } = require('./studioAiPause');
const { handlePairs } = require('./studioPairs');
const { handleRoughCuts } = require('./studioRoughCuts');
const { handleHandEdits } = require('./studioHandEdits');
const { handleTeleprompterScripts } = require('./studioTeleprompterScripts');
const { handleSessionScript } = require('./studioSessionScript');
const { listScripts } = require('../lib/teleprompterScriptsStore');
const { listAudioPairs } = require('../lib/videoAudioPairsStore');
const { readRecordingCosts } = require('../lib/studioRecordingCostStore');

/** The most rows one read takes. resolveLimit's own ceiling. */
const READ_LIMIT = 1000;
/** Pairs are at most a few per recording; past this the screen would undercount. */
const PAIR_READ_LIMIT = 5000;

/** A search shorter than this is refused rather than run: one letter matches
 *  nearly every recording and says nothing. */
const MIN_QUERY_CHARS = 2;
const MAX_QUERY_CHARS = 200;

/** The most recordings one search returns. searchTranscripts' ceiling is 100. */
const SEARCH_LIMIT = 50;

/** How long the browser keeps a thumbnail. Drive's preview of a finished
 *  video does not change, and every one re-fetched is a request against the
 *  global rate limit. */
const THUMBNAIL_CACHE_SECONDS = 24 * 60 * 60;

/** An access token is good for an hour; re-mint well inside that. */
const TOKEN_REUSE_MS = 40 * 60 * 1000;

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId:    String(req?.authUser?.id || '').trim(),
  };
}

/**
 * Reused across thumbnail requests in one warm process. Without it, a screen
 * of forty pictures is forty OAuth refreshes against Google before a single
 * image is fetched. `pending` is the refresh already in flight: previews
 * arrive together, so without it every request that found the cache empty
 * minted its own token anyway — the cost this cache exists to prevent.
 */
let cachedToken = { value: '', at: 0 };
let pendingToken = null;

async function driveToken() {
  if (cachedToken.value && Date.now() - cachedToken.at < TOKEN_REUSE_MS) {
    return { ok: true, token: cachedToken.value };
  }
  if (!pendingToken) {
    pendingToken = (async () => {
      const res = await googleDrive.getAccessToken();
      if (!res.ok) return res;
      cachedToken = { value: res.data.accessToken, at: Date.now() };
      return { ok: true, token: cachedToken.value };
    })().finally(() => { pendingToken = null; });
  }
  return pendingToken;
}

function forgetToken(stale) {
  // Only forget the token that was refused — a newer one minted meanwhile stays.
  if (!stale || cachedToken.value === stale) cachedToken = { value: '', at: 0 };
}

/**
 * The transcript state of every listed source, read in batches the store
 * accepts. Null when any batch fails: the list still loads and each file says
 * "could not be read" — a transcript problem must not take the whole Footage
 * screen down, and must not read as "not transcribed yet" either.
 */
async function readTranscriptStates(sourceRows, scope) {
  return readStatesInBatches(sourceRows, scope, listTranscriptStates, MAX_STATE_IDS);
}

/**
 * The cut-marks state of every listed source (Reel Spinner 1d), on the same
 * terms: a failed read leaves the list up and each file says "could not
 * tell", never "not checked yet". That matters here more than anywhere — the
 * table is new, and a database that has not had docs/SQL/video_cut_marks_setup.sql
 * run must not take the Footage screen down with it.
 */
async function readCutMarkStates(sourceRows, scope) {
  return readStatesInBatches(sourceRows, scope, listCutMarkStates, MAX_CUT_STATE_IDS);
}

async function readStatesInBatches(sourceRows, scope, listStates, maxIds) {
  const ids = sourceRows.map((row) => String(row?.id || '').trim()).filter(Boolean);
  const batches = [];
  for (let i = 0; i < ids.length; i += maxIds) batches.push(ids.slice(i, i + maxIds));
  const results = await Promise.all(batches.map((batch) => listStates(batch, scope)));
  const failed = results.find((r) => !r.ok);
  if (failed) return { states: null, error: failed.error || `status ${failed.status}` };
  return { states: Object.assign({}, ...results.map((r) => r.data)), error: '' };
}

/**
 * Whether recordings can be tied to scripts here, and the scripts to pick from.
 * Three answers the screen must not blur: `ready`; `not-set-up` (the table or
 * the script_id column is missing, so a picker would only fail); `unreadable`
 * (the database did not answer — say so, do not claim nothing is set up).
 */
function scriptLinkView(sessionRows, scripts) {
  if (scripts.notSetUp) return { state: 'not-set-up', scripts: [], error: scripts.error };
  if (!scripts.ok) return { state: 'unreadable', scripts: [], error: scripts.error || `status ${scripts.status}` };
  // scriptId is null (not '') on a row when the column is not in the database.
  if (sessionRows.some((row) => row.scriptId === null)) {
    return { state: 'not-set-up', scripts: [], error: SCRIPT_LINK_SQL_NOT_RUN };
  }
  return {
    state: 'ready',
    scripts: scripts.data.map((s) => ({ id: s.id, title: s.title })),
    error: '',
  };
}

async function sendFootage(req, res, urlObj) {
  const params = urlObj.searchParams;
  const read = readFilters({
    lane: params.get('lane'),
    from: params.get('from'),
    to: params.get('to'),
  });
  if (!read.ok) return sendErr(res, 400, read.error, { code: 'VALIDATION_ERROR' });

  const scope = requestScope(req);
  const [sessions, sources] = await Promise.all([
    listSessions(READ_LIMIT, scope),
    listSources(READ_LIMIT, scope),
  ]);
  // A failed read is an error, never an empty catalog: "you have no footage"
  // and "the database did not answer" must not be the same screen.
  if (!sessions.ok) return sendErr(res, sessions.status || 500, `Could not read the sessions: ${sessions.error}`);
  if (!sources.ok) return sendErr(res, sources.status || 500, `Could not read the files: ${sources.error}`);

  const [transcripts, cutMarks, pairs, costs, scripts] = await Promise.all([
    readTranscriptStates(sources.data, scope),
    readCutMarkStates(sources.data, scope),
    // Same terms as the states: a failed read keeps the list up and says so.
    listAudioPairs(PAIR_READ_LIMIT, scope),
    // What each recording cost in AI (SC-969), on the same terms.
    readRecordingCosts(scope),
    // The titles of the saved scripts, read NOW, so a rename shows everywhere (SC-985).
    listScripts(READ_LIMIT, scope),
  ]);
  const view = buildFootage({
    sessions: sessions.data,
    sources: sources.data,
    filters: read.filters,
    transcripts: transcripts.states,
    cutMarks: cutMarks.states,
    pairs: pairs.ok ? pairs.data : [],
    scripts: scripts.ok ? scripts.data : null,
  });
  // At the ceiling there may be more rows than were read, so the counts are a
  // floor and the screen has to say so.
  const truncated = sources.data.length >= READ_LIMIT || sessions.data.length >= READ_LIMIT;
  return sendOk(res, 200, {
    ...view,
    truncated,
    readLimit: READ_LIMIT,
    transcriptsError: transcripts.error,
    cutMarksError: cutMarks.error,
    pairsError: pairs.ok ? '' : (pairs.error || `status ${pairs.status}`),
    aiCost: costs.ok ? costs.data : null,
    aiCostError: costs.ok ? '' : (costs.error || `status ${costs.status}`),
    scriptLink: scriptLinkView(sessions.data, scripts),
  });
}

/**
 * What Reel Spinner would cut from one file (Reel Spinner 1d, 86bcwaw8e).
 * The source is looked up in THIS project first, so another project's file is
 * a 404 exactly like one that does not exist — never its marks. A file of ours
 * that has not been checked is a 200 with state `not_yet`: that is the ordinary
 * answer (lib/videoCutMarksStore.js), and the screen has a sentence for it.
 */
async function sendCuts(req, res, sourceId) {
  const scope = requestScope(req);
  const found = await getSourceById(sourceId, scope);
  if (!found.ok) {
    const status = found.status === 404 ? 404 : (found.status || 500);
    return sendErr(res, status, found.error || 'Source not found', { code: status === 404 ? 'NOT_FOUND' : undefined });
  }
  const read = await getCutMarksBySource(found.data.id, scope);
  if (!read.ok) {
    return sendErr(res, read.status || 500, `Could not read the cut marks: ${read.error}`);
  }
  return sendOk(res, 200, cutsViewFor(found.data.id, read.data));
}

/**
 * One file's transcript. The source is looked up in THIS project first, so
 * another project's source is a 404 exactly like one that does not exist —
 * never its transcript. A source of ours with no transcript yet is also a 404,
 * coded NO_TRANSCRIPT, because there is nothing to show; the list already says
 * why per file. The full text and the per-word timings are left out unless
 * asked for (?words=1): an hour of speech is ~1,000 segments, and the words
 * would multiply that several times over for a view that never shows them.
 */
async function sendTranscript(req, res, sourceId, urlObj) {
  const scope = requestScope(req);
  const found = await getSourceById(sourceId, scope);
  if (!found.ok) {
    const status = found.status === 404 ? 404 : (found.status || 500);
    return sendErr(res, status, found.error || 'Source not found', { code: status === 404 ? 'NOT_FOUND' : undefined });
  }
  const read = await getTranscriptBySource(found.data.id, scope);
  if (!read.ok) {
    return sendErr(res, read.status || 500, `Could not read the transcript: ${read.error}`);
  }
  if (!read.data) {
    return sendErr(res, 404, 'This file has not been transcribed yet.', { code: 'NO_TRANSCRIPT' });
  }
  const t = read.data;
  const body = {
    sourceId: t.sourceId,
    state: t.state,
    reason: t.reason,
    language: t.language,
    model: t.model,
    durationS: t.durationS,
    segments: t.segments,
    updatedAt: t.updatedAt,
  };
  if (urlObj.searchParams.get('words') === '1') body.words = t.words;
  return sendOk(res, 200, body);
}

/**
 * Search what was said (Studio Phase 2 · 6 of 6, 86bcdek0z). Every recording
 * in THIS project whose transcript holds all the words, newest transcript
 * first, each with the first few lines that say them and when.
 *
 * A query under MIN_QUERY_CHARS is a stated 400, never "every file". The
 * answer also carries how many recordings have a finished transcript, so the
 * screen can tell "nothing you said matches" from "nothing is transcribed
 * yet" — the same empty list, two different reasons (landmine 17).
 */
async function sendSearch(req, res, urlObj) {
  const q = String(urlObj.searchParams.get('q') || '').trim();
  if (q.length < MIN_QUERY_CHARS) {
    return sendErr(
      res,
      400,
      q
        ? `"${q}" is too short to search — type at least ${MIN_QUERY_CHARS} characters.`
        : `Type at least ${MIN_QUERY_CHARS} characters to search what you said.`,
      { code: 'QUERY_TOO_SHORT' }
    );
  }
  if (q.length > MAX_QUERY_CHARS) {
    return sendErr(res, 400, `Search for ${MAX_QUERY_CHARS} characters or fewer (got ${q.length}).`, { code: 'QUERY_TOO_LONG' });
  }

  const scope = requestScope(req);
  const [hits, sessions, sources] = await Promise.all([
    searchTranscripts(q, scope, SEARCH_LIMIT),
    listSessions(READ_LIMIT, scope),
    listSources(READ_LIMIT, scope),
  ]);
  if (!hits.ok) {
    // The store's 400 is "there is no word in that" (e.g. only punctuation);
    // anything else is the database, said as itself.
    if (hits.status === 400) return sendErr(res, 400, `"${q}" has no words in it to search for.`, { code: 'QUERY_HAS_NO_WORDS' });
    return sendErr(res, hits.status || 500, `Could not search the transcripts: ${hits.error}`);
  }
  if (!sessions.ok) return sendErr(res, sessions.status || 500, `Could not read the sessions: ${sessions.error}`);
  if (!sources.ok) return sendErr(res, sources.status || 500, `Could not read the files: ${sources.error}`);

  const states = await readTranscriptStates(sources.data, scope);
  const transcribedCount = states.states
    ? Object.values(states.states).filter((s) => s.state === 'done').length
    : null;
  const view = buildSearchResults({
    hits: hits.data,
    sources: sources.data,
    sessions: sessions.data,
    transcribedCount,
  });
  return sendOk(res, 200, {
    query: q,
    ...view,
    truncated: hits.data.length >= SEARCH_LIMIT,
    searchLimit: SEARCH_LIMIT,
    countTruncated: sources.data.length >= READ_LIMIT,
    countError: states.error,
  });
}

async function sendThumbnail(req, res, sourceId) {
  const found = await getSourceById(sourceId, requestScope(req));
  if (!found.ok) {
    const status = found.status === 404 ? 404 : (found.status || 500);
    return sendErr(res, status, found.error || 'Source not found', { code: status === 404 ? 'NOT_FOUND' : undefined });
  }
  const driveFileId = String(found.data.driveFileId || '').trim();
  if (!driveFileId) {
    return sendErr(res, 404, 'This file did not come from Drive, so there is no preview for it.', { code: 'NO_THUMBNAIL' });
  }

  let token = await driveToken();
  if (!token.ok) {
    return sendErr(res, 503, `Drive is not reachable for previews: ${token.error}`, { code: 'DRIVE_UNAVAILABLE' });
  }

  let meta = await googleDriveMeta(token.token, driveFileId);
  if (!meta.ok && meta.status === 401) {
    // The cached token expired or was revoked. Mint a fresh one and ask once
    // more, so the request that discovers the expiry is not the one that fails.
    forgetToken(token.token);
    token = await driveToken();
    if (!token.ok) {
      return sendErr(res, 503, `Drive is not reachable for previews: ${token.error}`, { code: 'DRIVE_UNAVAILABLE' });
    }
    meta = await googleDriveMeta(token.token, driveFileId);
  }
  if (!meta.ok) {
    if (meta.status === 401) forgetToken(token.token);
    const status = meta.status === 404 ? 404 : 502;
    return sendErr(res, status, `Drive would not describe this file: ${meta.error}`, { code: 'NO_THUMBNAIL' });
  }
  const link = String(meta.data?.thumbnailLink || '').trim();
  if (!meta.data?.hasThumbnail || !link) {
    return sendErr(res, 404, 'Drive has not drawn a preview for this file yet.', { code: 'NO_THUMBNAIL' });
  }

  let image;
  try {
    image = await fetch(link, { headers: { Authorization: `Bearer ${token.token}` } });
  } catch (err) {
    return sendErr(res, 502, `Could not fetch the preview from Drive: ${err.message}`, { code: 'NO_THUMBNAIL' });
  }
  const contentType = String(image.headers.get('content-type') || '');
  if (!image.ok || !contentType.startsWith('image/')) {
    if (image.status === 401) forgetToken(token.token);
    return sendErr(res, 502, `Drive answered ${image.status} for the preview.`, { code: 'NO_THUMBNAIL' });
  }
  const body = Buffer.from(await image.arrayBuffer());
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': body.length,
    'Cache-Control': `private, max-age=${THUMBNAIL_CACHE_SECONDS}`,
  });
  res.end(body);
  return undefined;
}

async function googleDriveMeta(token, fileId) {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`
    + '?fields=hasThumbnail,thumbnailLink&supportsAllDrives=true';
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    return { ok: false, status: 502, error: err.message };
  }
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, status: res.status, error: payload?.error?.message || `status ${res.status}` };
  }
  return { ok: true, status: 200, data: payload };
}

async function handle(req, res, pathname, method) {
  // Reel Spinner's moments and a rescore request; a pair's choice of sound.
  if (await handleMoments(req, res, pathname, method)) return true;
  if (await handleAiPause(req, res, pathname, method)) return true;
  if (await handlePairs(req, res, pathname, method)) return true;
  if (await handleRoughCuts(req, res, pathname, method)) return true;
  if (await handleHandEdits(req, res, pathname, method)) return true;
  if (await handleTeleprompterScripts(req, res, pathname, method)) return true;
  if (await handleSessionScript(req, res, pathname, method)) return true;
  if (method !== 'GET') return false;

  if (pathname === '/api/studio/footage') {
    await sendFootage(req, res, getUrlObj(req));
    return true;
  }

  if (pathname === '/api/studio/search') {
    await sendSearch(req, res, getUrlObj(req));
    return true;
  }

  const thumb = pathname.match(/^\/api\/studio\/sources\/([^/]+)\/thumbnail$/);
  if (thumb) {
    // true means it has ALREADY sent the 429 (CLAUDE.md landmine 11).
    if (checkEndpointLimit(req, res, 'studio.thumbnail')) return true;
    await sendThumbnail(req, res, decodeURIComponent(thumb[1]));
    return true;
  }

  const cuts = pathname.match(/^\/api\/studio\/sources\/([^/]+)\/cuts$/);
  if (cuts) {
    await sendCuts(req, res, decodeURIComponent(cuts[1]));
    return true;
  }

  const transcript = pathname.match(/^\/api\/studio\/sources\/([^/]+)\/transcript$/);
  if (transcript) {
    await sendTranscript(req, res, decodeURIComponent(transcript[1]), getUrlObj(req));
    return true;
  }

  return false;
}

const manifest = {
  id:       'studio',
  label:    'Studio',
  prefixes: ['/api/studio'],
};

module.exports = { scriptLinkView, handle, manifest, READ_LIMIT, SEARCH_LIMIT, MIN_QUERY_CHARS };
