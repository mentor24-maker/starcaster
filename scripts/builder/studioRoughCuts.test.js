'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Reel Spinner 4c (SC-835) — the Rough cuts screen's server half.
 *
 * The pure view (lib/studioRoughCuts.js) is tested directly; the route
 * (routes/studioRoughCuts.js, through routes/studio.js) is driven end to end
 * against the fake database that reads its schema FROM the setup SQL, so the
 * tenant columns are the real ones. Verdicts are checked on the stored ROW,
 * never trusted from the answer.
 */

const { roughCutsView, savedSeconds } = require('../../lib/studioRoughCuts');

const SQL_DIR = path.join(__dirname, '..', '..', 'docs', 'SQL');
const SQL_TEXT = ['video_studio_setup.sql', 'video_transcripts_setup.sql', 'video_cut_marks_setup.sql', 'video_reel_spinner_setup.sql', 'video_edits_start_at.sql', 'video_edit_sound_requests.sql']
  .map((file) => fs.readFileSync(path.join(SQL_DIR, file), 'utf8'))
  .join('\n');
const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');

const supabasePath = require.resolve('../../lib/supabase.js');
const contextForPath = require.resolve('../../lib/contextFor.js');
const MODULES = [
  '../../lib/projectScope.js',
  '../../lib/videoSessionsStore.js',
  '../../lib/videoSourcesStore.js',
  '../../lib/videoTranscriptsStore.js',
  '../../lib/videoCutMarksStore.js',
  '../../lib/videoMomentsStore.js',
  '../../lib/videoAudioPairsStore.js',
  '../../lib/videoEditsStore.js',
  '../../lib/videoEditStartRequestsStore.js',
  '../../lib/videoEditSoundRequestsStore.js',
  '../../routes/studioMoments.js',
  '../../routes/studioPairs.js',
  '../../routes/studioRoughCuts.js',
  '../../routes/studio.js',
].map((p) => require.resolve(p));

const SCOPE_A = { projectId: 'proj_a', userId: 'user_1' };
const SCOPE_B = { projectId: 'proj_b', userId: 'user_2' };

// ── the pure view ───────────────────────────────────────────────────────────

function edit(id, extra = {}) {
  return {
    id, sourceId: 's1', kind: 'full', momentIndex: null, status: 'review',
    keepRanges: [{ start_s: 0, end_s: 60 }, { start_s: 70, end_s: 100 }],
    roughCutDriveFileId: `rc-${id}`, daneNote: '', recutCount: 0, updatedAt: '', ...extra,
  };
}

test('time saved: a full edit is the recording minus what it keeps; a short, the gaps inside it', () => {
  assert.equal(savedSeconds(edit('f'), { durationS: 120 }), 30);
  assert.equal(savedSeconds(edit('f'), { durationS: null }), null, 'unknown length is said as unknown, never 0');
  assert.equal(savedSeconds(edit('s', { kind: 'short', keepRanges: [{ start_s: 40, end_s: 50 }, { start_s: 52, end_s: 60 }] }), null), 2);
});

test('groups: approved holds every step after it; drafts are counted as being made, never shown; failed is neither', () => {
  const view = roughCutsView({
    edits: [
      edit('a', { status: 'review' }),
      edit('b', { status: 'finished' }),
      edit('c', { status: 'skipped' }),
      edit('d', { status: 'sent_back', daneNote: 'shorter' }),
      edit('e', { status: 'rendering' }),
      edit('f', { status: 'failed' }),
    ],
    sources: [{ id: 's1', durationS: 120 }],
  });
  assert.deepEqual(view.counts, { waiting: 1, approved: 1, skipped: 1, sent_back: 1, making: 1 });
  assert.deepEqual(view.edits.map((e) => e.id), ['a', 'b', 'c', 'd']);
  assert.equal(view.edits[1].group, 'approved');
  assert.equal(view.edits[0].watchUrl, 'https://drive.google.com/file/d/rc-a/view');
});

test('newest recording first, then the full edit, then shorts in moment order; a short carries its moment', () => {
  const view = roughCutsView({
    edits: [
      edit('old', { sourceId: 's-old' }),
      edit('short1', { kind: 'short', momentIndex: 1 }),
      edit('short0', { kind: 'short', momentIndex: 0 }),
      edit('full', {}),
    ],
    sources: [
      { id: 's-old', recordedAt: '2026-10-01T00:00:00Z', localPath: '/m/IMG_0001.MOV' },
      { id: 's1', recordedAt: '2026-11-01T00:00:00Z', localPath: '/m/IMG_1962.MOV' },
    ],
    momentsBySource: {
      s1: { moments: [{ start_s: 10, end_s: 20, score: 91, reasons: ['warm'] }, { start_s: 30, end_s: 40, score: 70 }] },
    },
  });
  assert.deepEqual(view.edits.map((e) => e.id), ['full', 'short0', 'short1', 'old']);
  assert.equal(view.edits[0].recordingName, 'IMG_1962.MOV');
  assert.equal(view.edits[1].moment.score, 91);
  assert.deepEqual(view.edits[1].moment.reasons, ['warm']);
  assert.equal(view.edits[0].moment, null);
});

// ── the route, end to end ──────────────────────────────────────────────────

function withRoute() {
  const db = createFakeDb(parseSchemaText(SQL_TEXT));
  const saved = {};
  const swap = (p, exports) => {
    saved[p] = require.cache[p];
    require.cache[p] = { id: p, filename: p, loaded: true, exports };
  };
  swap(supabasePath, {
    isConfigured: () => true,
    tableConfig: () => ({
      videoSessions: 'video_sessions',
      videoSources: 'video_sources',
      videoTranscripts: 'video_transcripts',
      videoCutMarks: 'video_cut_marks',
      videoMoments: 'video_moments',
      videoAudioPairs: 'video_audio_pairs',
      videoEdits: 'video_edits',
      videoEditStartRequests: 'video_edit_start_requests',
      videoEditSoundRequests: 'video_edit_sound_requests',
    }),
    sbQuery: (args) => (db.refuse && db.refuse(args)) || db.sbQuery(args),
  });
  swap(contextForPath, { readContextFor: async () => ({ ok: true, status: 200, data: null }) });
  for (const p of MODULES) delete require.cache[p];
  const [, sessions, sources, , , moments, , edits] = MODULES.slice(0, 8).map((p) => require(p));
  const route = require(MODULES[MODULES.length - 1]);
  const restore = () => {
    for (const [p, entry] of Object.entries(saved)) {
      if (entry) require.cache[p] = entry; else delete require.cache[p];
    }
    for (const p of MODULES) delete require.cache[p];
  };
  return { db, route, sessions, sources, moments, edits, restore };
}

function call(route, url, scope, method = 'GET', body = undefined) {
  const req = {
    url, method, body,
    headers: { host: 'localhost' },
    projectContext: { project: { id: scope.projectId } },
    authUser: { id: scope.userId },
  };
  const res = {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    writeHead(status, headers) {
      this.statusCode = status;
      for (const [k, v] of Object.entries(headers || {})) this.headers[k.toLowerCase()] = v;
    },
    end(chunk) { this.body = chunk; },
  };
  const pathname = new URL(url, 'http://localhost').pathname;
  return route.handle(req, res, pathname, method).then((handled) => ({ handled, res, json: () => JSON.parse(String(res.body)) }));
}

/** A recording with one rough cut waiting for review, the way the Mini leaves it. */
async function waitingEdit(ctx, scope, input = {}) {
  const session = await ctx.sessions.createSession({ title: 'A talk' }, scope);
  assert.equal(session.ok, true, session.error);
  const source = await ctx.sources.createSource({ sessionId: session.data.id, durationS: 149, ...input }, scope);
  assert.equal(source.ok, true, source.error);
  const made = await ctx.edits.createEdit(source.data.id, { kind: 'full', keepRanges: [{ start_s: 0, end_s: 123 }] }, scope);
  assert.equal(made.ok, true, made.error);
  for (const [to, patch] of [['rendering', {}], ['review', { roughCutDriveFileId: `rc-${made.data.id}` }]]) {
    const moved = await ctx.edits.moveEdit(made.data.id, to, patch, scope);
    assert.equal(moved.ok, true, moved.error);
  }
  return { sourceId: source.data.id, editId: made.data.id };
}

async function storedStatus(ctx, editId, scope) {
  const row = await ctx.edits.getEditById(editId, scope);
  assert.equal(row.ok, true, row.error);
  return row.data;
}

test('GET /api/studio/rough-cuts lists this project only — another project\'s edits never appear', async () => {
  const ctx = withRoute();
  try {
    const mine = await waitingEdit(ctx, SCOPE_A);
    const theirs = await waitingEdit(ctx, SCOPE_B);
    const { res, json } = await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A);
    assert.equal(res.statusCode, 200, res.body);
    const data = json().data;
    assert.deepEqual(data.edits.map((e) => e.id), [mine.editId]);
    assert.equal(data.counts.waiting, 1);
    assert.equal(data.edits[0].lengthS, 123);
    assert.equal(data.edits[0].savedS, 26);
    assert.equal(data.edits[0].watchUrl, `https://drive.google.com/file/d/rc-${mine.editId}/view`);
    assert.ok(!JSON.stringify(data).includes(theirs.editId));
  } finally {
    ctx.restore();
  }
});

test('each verdict writes that status to the stored row', async () => {
  for (const status of ['approved', 'skipped']) {
    const ctx = withRoute();
    try {
      const { editId } = await waitingEdit(ctx, SCOPE_A);
      const { res, json } = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status });
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(json().data.status, status);
      assert.equal((await storedStatus(ctx, editId, SCOPE_A)).status, status);
      const list = (await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A)).json().data;
      assert.equal(list.counts.waiting, 0);
      assert.equal(list.counts[status], 1);
    } finally {
      ctx.restore();
    }
  }
});

test('send back stores the note with it, and without a note is refused with nothing written', async () => {
  const ctx = withRoute();
  try {
    const { editId } = await waitingEdit(ctx, SCOPE_A);
    const bare = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'sent_back', daneNote: '  ' });
    assert.equal(bare.res.statusCode, 400, bare.res.body);
    assert.equal((await storedStatus(ctx, editId, SCOPE_A)).status, 'review');

    const sent = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'sent_back', daneNote: 'cut the weather' });
    assert.equal(sent.res.statusCode, 200, sent.res.body);
    const row = await storedStatus(ctx, editId, SCOPE_A);
    assert.equal(row.status, 'sent_back');
    assert.equal(row.daneNote, 'cut the weather');
  } finally {
    ctx.restore();
  }
});

test('a verdict out of order, on another project\'s edit, or touching another field is refused', async () => {
  const ctx = withRoute();
  try {
    const { editId } = await waitingEdit(ctx, SCOPE_A);
    const theirs = await waitingEdit(ctx, SCOPE_B);

    const cross = await call(ctx.route, `/api/studio/rough-cuts/${theirs.editId}/review`, SCOPE_A, 'POST', { status: 'approved' });
    assert.equal(cross.res.statusCode, 404, cross.res.body);
    assert.equal((await storedStatus(ctx, theirs.editId, SCOPE_B)).status, 'review');

    const extra = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'approved', musicTrack: 'x' });
    assert.equal(extra.res.statusCode, 400, extra.res.body);
    const machine = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'uploading' });
    assert.equal(machine.res.statusCode, 400, machine.res.body);
    assert.equal((await storedStatus(ctx, editId, SCOPE_A)).status, 'review');

    await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'skipped' });
    const twice = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'approved' });
    assert.equal(twice.res.statusCode, 409, twice.res.body);
    assert.equal((await storedStatus(ctx, editId, SCOPE_A)).status, 'skipped');
  } finally {
    ctx.restore();
  }
});

test('a failed read is an error, never "no rough cuts yet"', async () => {
  const ctx = withRoute();
  try {
    ctx.db.refuse = (req) => (req.table === 'video_edits' && !String(req.query || '').startsWith('select=project_id,owner_user_id')
      ? Promise.resolve({ ok: false, status: 503, error: 'the database is resting' })
      : null);
    const { res } = await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A);
    assert.equal(res.statusCode, 503);
    assert.match(String(res.body), /Could not read the rough cuts: the database is resting/);
  } finally {
    ctx.restore();
  }
});

test('a waiting rough cut is shown even when the project has more edits than one read takes', async () => {
  const ctx = withRoute();
  try {
    const { editId } = await waitingEdit(ctx, SCOPE_A);
    const rows = ctx.db.data.get('video_edits');
    const waitingRow = rows.find((r) => r.id === editId);
    const { EDIT_READ_LIMIT } = require('../../routes/studioRoughCuts.js');
    // More answered edits than the read limit, all updated BEFORE the waiting
    // one, so a single oldest-first read of every status stops before it.
    for (let i = 0; i < EDIT_READ_LIMIT + 5; i += 1) {
      rows.push({
        ...waitingRow,
        id: `b0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        kind: 'short',
        moment_index: i,
        status: 'skipped',
        updated_at: new Date(Date.UTC(2020, 0, 1) + i * 1000).toISOString(),
      });
    }
    const { res, json } = await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A);
    assert.equal(res.statusCode, 200, res.body);
    const data = json().data;
    assert.equal(data.counts.waiting, 1, 'the cut waiting on Dane must never be the one cut off');
    assert.ok(data.edits.some((e) => e.id === editId && e.group === 'waiting'));
    assert.equal(data.truncated, true, 'the answered counts are a minimum, and the answer says so');
    assert.equal(data.waitingTruncated, false);
  } finally {
    ctx.restore();
  }
});

test('an approved video that did not upload is shown, and old machine failures neither push it off nor count as truncation', async () => {
  const ctx = withRoute();
  try {
    const { editId } = await waitingEdit(ctx, SCOPE_A);
    const rows = ctx.db.data.get('video_edits');
    const base = rows.find((r) => r.id === editId);
    const { EDIT_READ_LIMIT } = require('../../routes/studioRoughCuts.js');
    const { UPLOAD_PROBLEM_PREFIX } = require('../../lib/videoEditsStore.js');
    // More old machine failures than one read takes, all OLDER than the upload problem.
    for (let i = 0; i < EDIT_READ_LIMIT + 5; i += 1) {
      rows.push({
        ...base,
        id: `c0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        kind: 'short', moment_index: i, status: 'failed', error: 'ffmpeg could not render it',
        updated_at: new Date(Date.UTC(2020, 0, 1) + i * 1000).toISOString(),
      });
    }
    const notUploaded = 'd0000000-0000-4000-8000-000000000001';
    rows.push({
      ...base, id: notUploaded, kind: 'short', moment_index: 999, status: 'failed',
      error: `${UPLOAD_PROBLEM_PREFIX}YouTube refused it (invalid title)`,
      updated_at: new Date(Date.UTC(2026, 10, 22)).toISOString(),
    });
    const { res, json } = await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A);
    assert.equal(res.statusCode, 200, res.body);
    const data = json().data;
    const shown = data.edits.find((e) => e.id === notUploaded);
    assert.ok(shown, 'the approved video that did not upload is on the screen');
    assert.equal(shown.group, 'approved');
    assert.match(shown.uploadProblem, /invalid title/);
    assert.equal(data.counts.approved, 1, 'machine failures are not counted');
    assert.equal(data.truncated, false, 'old machine failures are never read, so they cannot truncate the read');
  } finally {
    ctx.restore();
  }
});

test('Upload again sends a refused upload back to finished, and refuses any other failed edit (SC-997)', async () => {
  const ctx = withRoute();
  try {
    const { editId } = await waitingEdit(ctx, SCOPE_A);
    const { UPLOAD_PROBLEM_PREFIX } = require('../../lib/videoEditsStore.js');
    const row = ctx.db.data.get('video_edits').find((r) => r.id === editId);
    row.status = 'failed';
    row.error = 'ffmpeg exited 1';
    const no = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'finished' });
    assert.equal(no.res.statusCode, 409, no.res.body);
    assert.equal(row.status, 'failed');
    row.error = `${UPLOAD_PROBLEM_PREFIX}quota`;
    const yes = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'finished' });
    assert.equal(yes.res.statusCode, 200, yes.res.body);
    assert.equal(row.status, 'finished');
    assert.ok(!row.error);
  } finally {
    ctx.restore();
  }
});

test('each rough cut names its music in words, and says when none was picked', async () => {
  const ctx = withRoute();
  try {
    const picked = await waitingEdit(ctx, SCOPE_A);
    const none = await waitingEdit(ctx, SCOPE_A);
    const row = ctx.db.data.get('video_edits').find((r) => r.id === picked.editId);
    row.music_track = 'inspired';
    const data = (await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A)).json().data;
    const byId = Object.fromEntries(data.edits.map((e) => [e.id, e]));
    assert.deepEqual(byId[picked.editId].music, { trackId: 'inspired', label: 'Inspired, Kevin MacLeod' });
    assert.deepEqual(byId[none.editId].music, { trackId: '', label: 'No music picked' });
  } finally {
    ctx.restore();
  }
});

test('a note that is not text is refused, never saved as "[object Object]"', async () => {
  const ctx = withRoute();
  try {
    const { editId } = await waitingEdit(ctx, SCOPE_A);
    for (const daneNote of [{}, ['cut it'], 42]) {
      const { res } = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'sent_back', daneNote });
      assert.equal(res.statusCode, 400, `${JSON.stringify(daneNote)}: ${res.body}`);
    }
    const row = await storedStatus(ctx, editId, SCOPE_A);
    assert.equal(row.status, 'review');
    assert.equal(row.daneNote, '');
  } finally {
    ctx.restore();
  }
});

test('a rough cut id that is not a valid address is a 400, not a crash', async () => {
  const ctx = withRoute();
  try {
    const { res } = await call(ctx.route, '/api/studio/rough-cuts/%E0%A4%A/review', SCOPE_A, 'POST', { status: 'approved' });
    assert.equal(res.statusCode, 400, res.body);
    assert.match(String(res.body), /not a valid address/);
  } finally {
    ctx.restore();
  }
});

test('Reel Spinner 6a: the YouTube text saves on its own or with Approve, and the list carries it back', async () => {
  const ctx = withRoute();
  try {
    const { editId } = await waitingEdit(ctx, SCOPE_A);
    const saved = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', {
      youtubeTitle: '  Building courts together ', youtubeTags: ['tennis', ' delray '],
    });
    assert.equal(saved.res.statusCode, 200, saved.res.body);
    const row = await storedStatus(ctx, editId, SCOPE_A);
    assert.equal(row.status, 'review');
    assert.equal(row.youtubeTitle, 'Building courts together');
    assert.deepEqual(row.youtubeTags, ['tennis', 'delray']);

    const list = await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A, 'GET');
    const card = JSON.parse(list.res.body).data.edits.find((e) => e.id === editId);
    assert.equal(card.youtube.title, 'Building courts together');
    // The description is still empty, so the card says why.
    assert.match(card.youtube.missing, /^YouTube text not written yet/);

    const tooLong = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { youtubeTitle: 'x'.repeat(101) });
    assert.equal(tooLong.res.statusCode, 400, tooLong.res.body);

    const approved = await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', {
      status: 'approved', youtubeDescription: 'About WaveCenter.',
    });
    assert.equal(approved.res.statusCode, 200, approved.res.body);
    const after = await storedStatus(ctx, editId, SCOPE_A);
    assert.equal(after.status, 'approved');
    assert.equal(after.youtubeDescription, 'About WaveCenter.');
  } finally {
    ctx.restore();
  }
});

// ── Start at (SC-987) ──────────────────────────────────────────────────────

const START = (editId) => `/api/studio/rough-cuts/${editId}/start-at`;

test('Start at: the time is saved as a pending request, read back from the stored row, and the card says it is waiting', async () => {
  const ctx = withRoute();
  try {
    const { editId } = await waitingEdit(ctx, SCOPE_A);
    const { res, json } = await call(ctx.route, START(editId), SCOPE_A, 'POST', { startS: 12 });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(json().data.startS, 12);
    // the row is read through the store, never trusted from the answer
    const stored = await require('../../lib/videoEditStartRequestsStore.js').listRequests(SCOPE_A);
    assert.equal(stored.ok, true, stored.error);
    assert.deepEqual(stored.data.map((r) => [r.editId, r.startS, r.appliedAt]), [[editId, 12, '']]);
    // the edit itself is untouched: still waiting, no re-cut counted, no AI
    const edit = await storedStatus(ctx, editId, SCOPE_A);
    assert.equal(edit.status, 'review');
    assert.equal(edit.recutCount, 0);
    const list = (await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A)).json().data;
    assert.equal(list.startAtError, '');
    assert.equal(list.edits[0].startAt.canSet, true);
    assert.equal(list.edits[0].startAt.last.state, 'waiting');
    // asking again is the same row, set pending again
    await call(ctx.route, START(editId), SCOPE_A, 'POST', { startS: 20 });
    const again = await require('../../lib/videoEditStartRequestsStore.js').listRequests(SCOPE_A);
    assert.deepEqual(again.data.map((r) => r.startS), [20]);
  } finally {
    ctx.restore();
  }
});

test('Start at: a time before 0:00, past the end, not later than the opening, or on a non-review edit is refused and nothing is saved', async () => {
  const ctx = withRoute();
  try {
    const { editId } = await waitingEdit(ctx, SCOPE_A); // keeps 0-123 s
    for (const [startS, status, word] of [[-1, 400, '0:00'], [123, 400, 'past the end'], [500, 400, 'past the end'], [0, 400, 'already starts'], ['12', 400, 'number']]) {
      const { res, json } = await call(ctx.route, START(editId), SCOPE_A, 'POST', { startS });
      assert.equal(res.statusCode, status, `${startS}: ${res.body}`);
      assert.ok(json().error.message.includes(word), json().error.message);
    }
    const other = await call(ctx.route, START(editId), SCOPE_B, 'POST', { startS: 12 });
    assert.equal(other.res.statusCode, 404);
    const extra = await call(ctx.route, START(editId), SCOPE_A, 'POST', { startS: 12, status: 'approved' });
    assert.equal(extra.res.statusCode, 400);
    await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'approved' });
    const late = await call(ctx.route, START(editId), SCOPE_A, 'POST', { startS: 12 });
    assert.equal(late.res.statusCode, 409);
    const stored = await require('../../lib/videoEditStartRequestsStore.js').listRequests(SCOPE_A);
    assert.deepEqual(stored.data, []);
    const list = (await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A)).json().data;
    assert.equal(list.edits[0].startAt.canSet, false);
  } finally {
    ctx.restore();
  }
});

test('Start at: a short is refused, and a settled request shows where it really started or why it could not', async () => {
  const ctx = withRoute();
  try {
    const { sourceId, editId } = await waitingEdit(ctx, SCOPE_A);
    const short = await ctx.edits.createEdit(sourceId, { kind: 'short', momentIndex: 0, keepRanges: [{ start_s: 5, end_s: 20 }] }, SCOPE_A);
    assert.equal(short.ok, true, short.error);
    for (const to of ['rendering', 'review']) await ctx.edits.moveEdit(short.data.id, to, to === 'review' ? { roughCutDriveFileId: 'rc-s' } : {}, SCOPE_A);
    const refused = await call(ctx.route, START(short.data.id), SCOPE_A, 'POST', { startS: 8 });
    assert.equal(refused.res.statusCode, 409);

    const store = require('../../lib/videoEditStartRequestsStore.js');
    await call(ctx.route, START(editId), SCOPE_A, 'POST', { startS: 12 });
    const pending = await store.listPending(SCOPE_A);
    assert.equal(pending.data.length, 1);
    const settled = await store.settleRequest(editId, { snappedStartS: 11.8, requestedAt: pending.data[0].requestedAt }, SCOPE_A);
    assert.equal(settled.ok, true, settled.error);
    assert.equal((await store.listPending(SCOPE_A)).data.length, 0);
    const list = (await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A)).json().data;
    const done = list.edits.find((e) => e.id === editId).startAt.last;
    assert.deepEqual([done.state, done.startS, done.snappedS], ['done', 12, 11.8]);
    // settling twice, or settling a request that was replaced, writes nothing
    const twice = await store.settleRequest(editId, { error: 'x' }, SCOPE_A);
    assert.equal(twice.ok, false);
  } finally {
    ctx.restore();
  }
});

// ── Re-cut with the cleaner sound (SC-1002) ────────────────────────────────

const SOUND = (editId) => `/api/studio/rough-cuts/${editId}/recut-sound`;
const { cleanerSoundFor } = require('../../lib/studioRoughCuts');

test('Sound: the offer shows only on a review cut made with the phone while the line-up chooses the other recording', () => {
  const pair = { sourceAId: 's1', sourceBId: 'z1', status: 'done', offsetS: 2, audioSourceId: 'z1', chosenBy: 'measured' };
  const sources = [{ id: 's1', localPath: '/m/IMG_1.MOV' }, { id: 'z1', localPath: '/m/zoom.mp4' }];
  const view = (e, pairs = [pair], soundRequests = []) => roughCutsView({ edits: [e], sources, pairs, soundRequests }).edits[0].sound;
  const offered = view(edit('a'));
  assert.deepEqual([offered.canRecut, offered.madeWith, offered.available], [true, 'IMG_1.MOV', 'zoom.mp4']);
  // read from the other recording's side too
  assert.equal(cleanerSoundFor({ sourceId: 'z1' }, [{ ...pair, audioSourceId: 's1' }]).toId, 's1');
  // already using the chosen sound: neither line nor button
  assert.equal(view(edit('b', { audioSourceId: 'z1' })).canRecut, false);
  // the line-up chose the phone itself, is not done, or has no offset: nothing to offer
  assert.equal(view(edit('c'), [{ ...pair, audioSourceId: 's1' }]).canRecut, false);
  assert.equal(view(edit('d'), [{ ...pair, status: 'failed' }]).canRecut, false);
  assert.equal(view(edit('e'), [{ ...pair, offsetS: null }]).canRecut, false);
  assert.equal(view(edit('f'), []).canRecut, false);
  // approved, skipped and published work is never offered it
  for (const status of ['approved', 'skipped', 'finished', 'on_youtube', 'sent_back']) {
    assert.equal(view(edit(`g-${status}`, { status })).canRecut, false, status);
  }
  // what the Mini last did with the press
  const withReq = (r) => view(edit('h'), [pair], [{ editId: 'h', ...r }]).last;
  assert.equal(withReq({ appliedAt: '', error: '' }).state, 'waiting');
  assert.deepEqual(withReq({ appliedAt: 't', error: 'no working copy' }), { state: 'refused', reason: 'no working copy' });
  assert.equal(withReq({ appliedAt: 't', error: '' }).state, 'done');
});

test('Sound: pressing the button saves one pending request, read back, and a second press is the same row', async () => {
  const ctx = withRoute();
  try {
    const { sourceId, editId } = await waitingEdit(ctx, SCOPE_A);
    const pairs = require('../../lib/videoAudioPairsStore.js');
    const zoom = await ctx.sources.createSource({ sessionId: (await ctx.sources.getSourceById(sourceId, SCOPE_A)).data.sessionId, durationS: 150 }, SCOPE_A);
    assert.equal(zoom.ok, true, zoom.error);
    // no line-up yet: nothing to re-cut
    const none = await call(ctx.route, SOUND(editId), SCOPE_A, 'POST', {});
    assert.equal(none.res.statusCode, 409);
    const saved = await pairs.upsertAudioPair(sourceId, zoom.data.id, { status: 'done', offsetS: 2, audioSourceId: zoom.data.id }, SCOPE_A);
    assert.equal(saved.ok, true, saved.error);

    const { res, json } = await call(ctx.route, SOUND(editId), SCOPE_A, 'POST', {});
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(json().data.editId, editId);
    const store = require('../../lib/videoEditSoundRequestsStore.js');
    const stored = await store.listRequests(SCOPE_A);
    assert.deepEqual(stored.data.map((r) => [r.editId, r.appliedAt]), [[editId, '']]);
    // the edit itself is untouched by the press
    assert.equal((await storedStatus(ctx, editId, SCOPE_A)).status, 'review');
    const list = (await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A)).json().data;
    assert.equal(list.soundError, '');
    assert.equal(list.edits[0].sound.canRecut, true);
    assert.equal(list.edits[0].sound.last.state, 'waiting');
    await call(ctx.route, SOUND(editId), SCOPE_A, 'POST', {});
    assert.equal((await store.listRequests(SCOPE_A)).data.length, 1);
    // another project cannot press it
    assert.equal((await call(ctx.route, SOUND(editId), SCOPE_B, 'POST', {})).res.statusCode, 404);
    // settled: the Mini's answer shows, and settling twice writes nothing
    const pending = await store.listPending(SCOPE_A);
    const settled = await store.settleRequest(editId, { soundSourceId: zoom.data.id, requestedAt: pending.data[0].requestedAt }, SCOPE_A);
    assert.equal(settled.ok, true, settled.error);
    assert.equal((await store.listPending(SCOPE_A)).data.length, 0);
    assert.equal((await store.settleRequest(editId, { error: 'x' }, SCOPE_A)).ok, false);
    // once approved, the button is refused
    await call(ctx.route, `/api/studio/rough-cuts/${editId}/review`, SCOPE_A, 'POST', { status: 'approved' });
    assert.equal((await call(ctx.route, SOUND(editId), SCOPE_A, 'POST', {})).res.statusCode, 409);
  } finally {
    ctx.restore();
  }
});

test('Sound: until the SQL file is run the list says the button is off and why, and the rest of the screen still loads', async () => {
  const ctx = withRoute();
  try {
    await waitingEdit(ctx, SCOPE_A);
    ctx.db.refuse = (args) => (args.table === 'video_edit_sound_requests'
      ? { ok: false, status: 404, error: 'relation "public.video_edit_sound_requests" does not exist' } : null);
    const { res, json } = await call(ctx.route, '/api/studio/rough-cuts', SCOPE_A);
    assert.equal(res.statusCode, 200, res.body);
    assert.match(json().data.soundError, /video_edit_sound_requests\.sql has not been run/);
    assert.equal(json().data.edits.length, 1);
  } finally {
    ctx.restore();
  }
});
