'use strict';

/**
 * video_sessions — one recording session (a shoot, a talk, a screen capture).
 * Its media files live in video_sources, one row per file.
 *
 * Table: docs/SQL/video_studio_setup.sql. Studio Phase 1 · 1 of 8 (86bbjv681);
 * nothing ingests or renders yet — this is the place those slices write to.
 *
 * Every function returns the `{ ok, status, data }` envelope, never a bare row
 * (DOCTRINE 5.10): `session.state` read off the envelope is `undefined` and
 * `session.status` is the HTTP status, which reads as a plausible answer.
 */

const { sbQuery, tableConfig } = require('./supabase');
const { scopedListQuery, scopedIdQuery, scopedInsertRow, scopedPatchRow } = require('./projectScope');
const { resolveLimit } = require('./storeLimit');
const { readField, unknownKeyError, timestampOrError } = require('./storeInput');

/**
 * The session lifecycle. It lives here rather than in a check constraint
 * because slices 4/8-6/8 each add stages to it, and every added stage would
 * otherwise be a schema migration. Extend the array; no SQL required.
 */
const SESSION_STATES = ['new', 'ingesting', 'synced', 'ready', 'failed'];

const MAX_TITLE_LENGTH = 300;

function table() {
  return tableConfig().videoSessions;
}

function safeText(value, max = 2000) {
  return String(value === 0 || value ? value : '').trim().slice(0, max);
}

/**
 * Are these two the SAME uuid — by Postgres's reading, not JavaScript's?
 *
 * Postgres stores a `uuid` canonically and compares it case-insensitively, so
 * `A115C635-...` and `a115c635-...` are one value to the database and two
 * different strings to `!==`. The id therefore comes back lowercase from a
 * read while the caller's copy keeps whatever casing they typed.
 *
 * Review reproduced the consequence end to end: `updateSession` handed an
 * UPPERCASE session id refused that session's OWN source with a 400 saying
 * "must belong to this session", while the same call in lowercase succeeded
 * and `select count(*) where id='A115C635-...'` found the row either way. The
 * row existed, the source genuinely belonged to it, and the answer was a
 * refusal that stated something untrue — the failure shape this ticket has
 * been about since round one, arriving through a string comparison.
 *
 * Whitespace is trimmed for the same reason the readers trim: a caller who
 * pasted an id with a trailing newline means the same uuid.
 */
function sameUuid(a, b) {
  const left = safeText(a, 120).toLowerCase();
  const right = safeText(b, 120).toLowerCase();
  return left !== '' && left === right;
}

/**
 * A confidence in 0..1, or a 400 saying so.
 *
 * It used to null anything non-numeric, so `updateSession(id, { syncConfidence:
 * 'high' })` answered ok:true and ERASED a measured 0.92. Same class as the
 * unparseable date above, and as the probe numbers in videoSourcesStore — an
 * invalid input that destroys the value it was meant to replace and reports
 * success. Every other invalid input in these stores is a 400; so is this one.
 *
 * Out-of-range is still CLAMPED rather than refused, which is a different
 * judgement on purpose: 1.4 is a legible answer from a sync pass that
 * over-normalised, and reading it as a percentage later is the real hazard.
 * `'high'` is not an answer at all.
 *
 * @returns {{ ok: true, value: number|null } | { ok: false, status, error }}
 */
function confidenceOrError(value, field) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return { ok: true, value: null };
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) {
      return { ok: false, status: 400, error: `${field} must be a number between 0 and 1` };
    }
    return { ok: true, value: Math.max(0, Math.min(parsed, 1)) };
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { ok: true, value: Math.max(0, Math.min(value, 1)) };
  }
  return { ok: false, status: 400, error: `${field} must be a number between 0 and 1` };
}

/**
 * Every field each entry point accepts. A key outside these lists is refused
 * rather than ignored — see unknownKeyError. `programAudioSourceId` is
 * deliberately absent from create: a session has no sources at the moment it is
 * created, so any id supplied there belongs to a DIFFERENT session, which is
 * the very thing updateSession now refuses.
 */
const SESSION_CREATE_FIELDS = ['title', 'state', 'recordedAt', 'syncConfidence'];
const SESSION_UPDATE_FIELDS = [
  'title', 'state', 'recordedAt', 'programAudioSourceId', 'syncConfidence', 'scriptId',
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCRIPT_LINK_SQL_NOT_RUN = 'Tying a recording to a script needs a database update that has not been run yet — docs/SQL/video_session_script_link.sql.';

/** The database said the script_id COLUMN is not there — not that it refused a request. */
function explainScriptLink(res) {
  if (res.ok) return res;
  const text = String(res.error || '');
  if (/script_id/.test(text) && /does not exist|schema cache|could not find the/i.test(text)) {
    return { ok: false, status: 503, error: SCRIPT_LINK_SQL_NOT_RUN, notSetUp: true };
  }
  return res;
}

function rowToSession(row) {
  if (!row) return null;
  return {
    id: safeText(row.id, 120),
    projectId: safeText(row.project_id, 120),
    ownerUserId: safeText(row.owner_user_id, 120),
    title: safeText(row.title, MAX_TITLE_LENGTH),
    recordedAt: row.recorded_at || '',
    state: safeText(row.state, 40) || 'new',
    programAudioSourceId: safeText(row.program_audio_source_id, 120),
    syncConfidence: row.sync_confidence === null || row.sync_confidence === undefined
      ? null
      : Number(row.sync_confidence),
    createdAt: row.created_at || '',
    // The saved teleprompter script this was read from (SC-985), by its id.
    // '' = none; null = the script_id column is not in this database yet
    // (docs/SQL/video_session_script_link.sql not run), which is not the same
    // thing as "no script chosen" and the screen says which.
    scriptId: Object.prototype.hasOwnProperty.call(row, 'script_id') ? safeText(row.script_id, 120) : null,
  };
}

async function createSession(input, scope = null) {
  const unknown = unknownKeyError(input, SESSION_CREATE_FIELDS);
  if (unknown) return unknown;

  // `.ok` is checked here like every other call site. It was read as
  // `readField(...).value` alone, which is safe only while neither field has a
  // distinct snake_case spelling — `title` and `state` are single words, so
  // readField can never return its supplied-twice refusal for them today. It
  // becomes a live bug the moment a field like `recordedAt` joins this list and
  // the 400 is swallowed into an undefined value, so the check goes in now
  // rather than as the next round of this ticket.
  const suppliedTitle = readField(input, 'title');
  if (!suppliedTitle.ok) return suppliedTitle;
  const title = safeText(suppliedTitle.value, MAX_TITLE_LENGTH);
  if (!title) return { ok: false, status: 400, error: 'A title is required' };

  // Whether the caller SUPPLIED a state is `.present`, never truthiness.
  // `safeText(false, 40)` is '' and `'' || 'new'` is 'new', so
  // `createSession({ state: false })` answered ok/201 and stored 'new' — a
  // value the caller never asked for, under a success — while `{ state: 0 }`,
  // `{ state: {} }` and `{ state: 'bogus' }` were all correctly 400s.
  // `updateSession` had always used `.present` and refused `false` properly;
  // only the create path coerced. Same defect as createSource's layerRole.
  const suppliedState = readField(input, 'state');
  if (!suppliedState.ok) return suppliedState;
  let state = 'new';
  if (suppliedState.present) {
    state = safeText(suppliedState.value, 40);
    if (!SESSION_STATES.includes(state)) {
      return { ok: false, status: 400, error: `state must be one of ${SESSION_STATES.join(', ')}` };
    }
  }

  const suppliedAt = readField(input, 'recordedAt');
  if (!suppliedAt.ok) return suppliedAt;
  const recordedAt = timestampOrError(suppliedAt.value, 'recordedAt');
  if (!recordedAt.ok) return recordedAt;

  const suppliedConfidence = readField(input, 'syncConfidence');
  if (!suppliedConfidence.ok) return suppliedConfidence;
  const confidence = confidenceOrError(suppliedConfidence.value, 'syncConfidence');
  if (!confidence.ok) return confidence;

  const row = await scopedInsertRow(table(), {
    title,
    state,
    recorded_at: recordedAt.value,
    sync_confidence: confidence.value,
  }, scope);

  const res = await sbQuery({
    method: 'POST',
    table: table(),
    query: 'select=*',
    headers: { Prefer: 'return=representation' },
    body: [row],
  });
  if (!res.ok) return res;
  const created = Array.isArray(res.data) ? res.data[0] : res.data;
  return { ok: true, status: 201, data: rowToSession(created) };
}

async function getSessionById(id, scope = null) {
  const sessionId = safeText(id, 120);
  if (!sessionId) return { ok: false, status: 400, error: 'id is required' };
  const query = await scopedIdQuery(table(), `id=eq.${encodeURIComponent(sessionId)}&select=*&limit=1`, scope);
  const res = await sbQuery({ method: 'GET', table: table(), query });
  if (!res.ok) return res;
  const found = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!found) return { ok: false, status: 404, error: 'Session not found' };
  return { ok: true, status: 200, data: rowToSession(found) };
}

/** Newest recordings first. Limit FIRST, scope second (DOCTRINE 5.10). */
async function listSessions(limit = 200, scope = null) {
  const bounded = resolveLimit(limit);
  if (!bounded.ok) return { ok: false, status: 400, error: bounded.error };
  const query = await scopedListQuery(
    table(),
    `select=*&order=recorded_at.desc.nullslast,created_at.desc&limit=${bounded.limit}`,
    scope
  );
  const res = await sbQuery({ method: 'GET', table: table(), query });
  if (!res.ok) return res;
  return {
    ok: true,
    status: 200,
    data: Array.isArray(res.data) ? res.data.map(rowToSession) : [],
  };
}

/**
 * One session by its exact title, or `data: null` when there is not one.
 *
 * Ingest (4/8) files everything into a HOLDING session named for its lane and
 * day, and needs to know whether today's already exists. It used to answer
 * that by scanning `listSessions(200, scope)` — which orders by `recorded_at`
 * desc, so once a project passes about 200 sessions any BACKFILLED older day
 * falls off the end of the page and a fresh holding session is made on every
 * single ingest. A list read is not a lookup, and the miss looked exactly like
 * a genuine "there isn't one". Found by review on 2026-09-16.
 *
 * A miss is `data: null` and NOT a 404, for the same reason the source finders
 * are: "we have not got this yet" and "the database is unreachable" have to
 * stay on different paths, or a caller retries a question that was already
 * answered.
 */
async function findSessionByTitle(title, scope = null) {
  const wanted = safeText(title, MAX_TITLE_LENGTH);
  if (!wanted) return { ok: false, status: 400, error: 'title is required' };
  const query = await scopedListQuery(
    table(),
    `title=eq.${encodeURIComponent(wanted)}&select=*&order=created_at.asc&limit=1`,
    scope
  );
  const res = await sbQuery({ method: 'GET', table: table(), query });
  if (!res.ok) return res;
  const found = Array.isArray(res.data) ? res.data[0] : res.data;
  return { ok: true, status: 200, data: found ? rowToSession(found) : null };
}

/**
 * Patch the fields the later slices move: state, the programme-audio source,
 * the sync confidence, the title, the recording time. Scoped PATCH verified
 * from the write's own representation — a 200 with no row back means the scope
 * filter excluded it, which is a failure, not an empty success.
 */
async function updateSession(id, patch, scope = null) {
  const sessionId = safeText(id, 120);
  if (!sessionId) return { ok: false, status: 400, error: 'id is required' };

  const unknown = unknownKeyError(patch, SESSION_UPDATE_FIELDS);
  if (unknown) return unknown;

  const next = {};
  const suppliedTitle = readField(patch, 'title');
  if (!suppliedTitle.ok) return suppliedTitle;
  if (suppliedTitle.present) {
    const title = safeText(suppliedTitle.value, MAX_TITLE_LENGTH);
    if (!title) return { ok: false, status: 400, error: 'A title is required' };
    next.title = title;
  }
  const suppliedState = readField(patch, 'state');
  if (!suppliedState.ok) return suppliedState;
  if (suppliedState.present) {
    const state = safeText(suppliedState.value, 40);
    if (!SESSION_STATES.includes(state)) {
      return { ok: false, status: 400, error: `state must be one of ${SESSION_STATES.join(', ')}` };
    }
    next.state = state;
  }
  const suppliedAt = readField(patch, 'recordedAt');
  if (!suppliedAt.ok) return suppliedAt;
  if (suppliedAt.present) {
    const when = timestampOrError(suppliedAt.value, 'recordedAt');
    if (!when.ok) return when;
    next.recorded_at = when.value;
  }
  const suppliedAudio = readField(patch, 'programAudioSourceId');
  if (!suppliedAudio.ok) return suppliedAudio;
  if (suppliedAudio.present) {
    const audioSourceId = safeText(suppliedAudio.value, 120) || null;
    if (audioSourceId) {
      // The source must belong to THIS project. The SQL deliberately carries
      // NO foreign key here — a second FK back to video_sources would be a
      // cycle that makes both tables undroppable — so this store is the only
      // place that can enforce it, and it didn't: project A could point its
      // session's programme audio at project B's source and get ok:true/200.
      // Review reproduced exactly that, and then B deleting its source leaves
      // A's session pointing at nothing. Same shape createSource already uses
      // for its session check.
      //
      // Required HERE rather than at the top of the file: videoSourcesStore
      // requires this module at load time, so a top-level require back is a
      // cycle, and the half-built module a cycle hands back is an empty
      // object — getSessionById undefined at the moment createSource needs it.
      const { getSourceById } = require('./videoSourcesStore');
      const owner = await getSourceById(audioSourceId, scope);
      // Only a genuine 404 means "no such source". A 500, a timeout or an auth
      // failure surfaces as itself rather than as a lie about what went wrong.
      if (!owner.ok && owner.status !== 404) return owner;
      if (!owner.ok || !owner.data) {
        return { ok: false, status: 404, error: 'That source does not exist in this project' };
      }
      // ...and it must belong to THIS session, not merely to this project.
      // Scoping alone stopped project A pointing at project B; one session over
      // inside the same project still landed ok:true/200, and deleting that
      // other session cascaded its sources away and left this one pointing at a
      // uuid nothing answers to. There is deliberately no foreign key on this
      // column — a second FK back to video_sources would be a cycle that makes
      // both tables undroppable — so this store is the only thing that can
      // catch it. Review reproduced the dangling pointer end to end.
      if (!sameUuid(owner.data.sessionId, sessionId)) {
        return {
          ok: false,
          status: 400,
          error: 'The programme audio source must belong to this session',
        };
      }
    }
    next.program_audio_source_id = audioSourceId;
  }
  const suppliedConfidence = readField(patch, 'syncConfidence');
  if (!suppliedConfidence.ok) return suppliedConfidence;
  if (suppliedConfidence.present) {
    const confidence = confidenceOrError(suppliedConfidence.value, 'syncConfidence');
    if (!confidence.ok) return confidence;
    next.sync_confidence = confidence.value;
  }
  const suppliedScript = readField(patch, 'scriptId');
  if (!suppliedScript.ok) return suppliedScript;
  if (suppliedScript.present) {
    const raw = suppliedScript.value;
    if (raw !== null && typeof raw !== 'string') {
      return { ok: false, status: 400, error: 'scriptId must be a script id, or null to clear it' };
    }
    const scriptId = safeText(raw, 120);
    if (scriptId) {
      if (!UUID_RE.test(scriptId)) {
        return { ok: false, status: 404, error: 'That script does not exist in this project' };
      }
      // The script must be in THIS project: the store looks it up under the
      // caller's scope, so another project's script is a 404, never a link.
      // Required here, like videoSourcesStore above, to stay out of any cycle.
      const { getScript } = require('./teleprompterScriptsStore');
      const found = await getScript(scriptId, scope);
      if (!found.ok) return found;
      next.script_id = found.data.id;
    } else {
      next.script_id = null;
    }
  }
  if (!Object.keys(next).length) {
    return { ok: false, status: 400, error: 'Nothing to update' };
  }

  const body = await scopedPatchRow(table(), next, scope);
  const query = await scopedIdQuery(table(), `id=eq.${encodeURIComponent(sessionId)}&select=*`, scope);
  const res = await sbQuery({
    method: 'PATCH',
    table: table(),
    query,
    headers: { Prefer: 'return=representation' },
    body,
  });
  if (!res.ok) return Object.prototype.hasOwnProperty.call(next, 'script_id') ? explainScriptLink(res) : res;
  const updated = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!updated) return { ok: false, status: 404, error: 'Session not found in this project' };
  return { ok: true, status: 200, data: rowToSession(updated) };
}

module.exports = {
  SESSION_STATES,
  SESSION_CREATE_FIELDS,
  SESSION_UPDATE_FIELDS,
  MAX_TITLE_LENGTH,
  SCRIPT_LINK_SQL_NOT_RUN,
  // Exported so a test can pin the boundary directly — clamped vs refused.
  confidenceOrError,
  // Exported so a test can pin uuid equality without driving a whole update.
  sameUuid,
  createSession,
  getSessionById,
  findSessionByTitle,
  listSessions,
  updateSession,
  rowToSession,
};
