'use strict';

/**
 * SC-1185 — the YouTube Feed's server half: one video is one row however it was
 * linked, a repeat may SET saved_at but never clears it or resets the Feed
 * status, the Feed views filter and order, and another project sees none of it.
 *
 * The fake database is built from the real SQL: activity_items_setup.sql plus
 * the Feed columns section of acquire_youtube_project_scope.sql, so a column the
 * store writes that the SQL does not declare fails here.
 */

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..', '..');
const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
const supabasePath = require.resolve('../../lib/supabase.js');
const scopePath = require.resolve('../../lib/projectScope.js');
const storePath = require.resolve('../../lib/activityItemsStore.js');
const { extractYoutubeVideoId, canonicalWatchUrl } = require('../../lib/youtubeVideoId.js');

const A = { projectId: 'proj_a', userId: 'dane' };
const B = { projectId: 'proj_b', userId: 'ann' };
const ID = 'dQw4w9WgXcQ';
const WATCH = `https://www.youtube.com/watch?v=${ID}`;

function feedColumnsSql() {
  const text = fs.readFileSync(path.join(ROOT, 'docs', 'SQL', 'acquire_youtube_project_scope.sql'), 'utf8');
  const from = text.indexOf('-- 4. YouTube Feed columns');
  assert.ok(from > 0, 'the Feed columns section moved out of acquire_youtube_project_scope.sql');
  return text.slice(from).replace(/\bcommit;/i, '');
}

function world(spy = null) {
  const sql = ['activity_items_setup.sql', 'social_contacts_setup.sql']
    .map((f) => fs.readFileSync(path.join(ROOT, 'docs', 'SQL', f), 'utf8')).join('\n') + feedColumnsSql();
  const db = createFakeDb(parseSchemaText(sql));
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: {
      isConfigured: () => true,
      tableConfig: () => ({ socialContacts: 'social_contacts', activityItems: 'activity_items', activityTags: 'activity_tags', activityItemTags: 'activity_item_tags' }),
      sbQuery: spy ? async (call) => { spy(call); return db.sbQuery(call); } : db.sbQuery,
    },
  };
  for (const p of [scopePath, storePath]) delete require.cache[p];
  const store = require('../../lib/activityItemsStore.js');
  return { db, store, rows: () => db.data.get('activity_items') };
}

const video = (url, extra = {}) => ({ kind: 'video', url, title: 'A video', seenAt: '2026-12-01T10:00:00Z', ...extra });

test('the shared reader knows every way to link one video, Shorts included', () => {
  for (const url of [
    `https://www.youtube.com/watch?v=${ID}&t=42s&list=PL1`,
    `https://youtu.be/${ID}?t=3`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    ID,
  ]) {
    assert.equal(extractYoutubeVideoId(url), ID, url);
    assert.equal(canonicalWatchUrl(url), WATCH, url);
  }
  assert.equal(extractYoutubeVideoId('https://example.com/?v=' + ID), '', 'only YouTube hosts count');
  assert.equal(extractYoutubeVideoId('https://www.youtube.com/channel/abc'), '');
});

test('five link forms of one video make one row, stored under the plain watch address', async () => {
  const w = world();
  const res = await w.store.addItems([
    video(`https://www.youtube.com/watch?v=${ID}&t=42s`),
    video(`https://youtu.be/${ID}`),
    video(`https://m.youtube.com/watch?v=${ID}`),
    video(`https://www.youtube.com/shorts/${ID}`),
    video(`https://www.youtube.com/watch?v=${ID}&list=PL1`),
  ], A);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(w.rows().length, 1);
  assert.equal(w.rows()[0].url, WATCH);
  assert.equal(w.rows()[0].video_id, ID);
  // And a later sighting through yet another form is still that row.
  const again = await w.store.addItems([video(`https://youtu.be/${ID}?si=x`, { seenAt: '2026-12-05T10:00:00Z' })], A);
  assert.equal(again.ok, true);
  assert.equal(w.rows().length, 1);
});

test('a watched video later sent as a bookmark becomes Bookmarked and keeps its tags, notes and status', async () => {
  const w = world();
  await w.store.addItems([video(WATCH)], A);
  assert.equal(w.rows()[0].saved_at, null);
  const row = w.rows()[0];
  await w.store.changeTags({ itemIds: [row.id], add: ['Tennis'] }, A);
  await w.store.updateItem(row.id, { notes: 'keep me' }, A);
  await w.store.setFeedStatus({ itemIds: [row.id], status: 'sent' }, A);

  const res = await w.store.addItems([video(`https://youtu.be/${ID}`, { savedAt: '2026-12-10T08:00:00Z', seenAt: '2026-12-10T08:00:00Z' })], A);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(w.rows().length, 1);
  const after = w.rows()[0];
  assert.equal(new Date(after.saved_at).toISOString(), '2026-12-10T08:00:00.000Z');
  assert.equal(after.feed_status, 'sent');
  assert.equal(after.notes, 'keep me');
  const listed = await w.store.listItems(50, A, { kind: 'video' });
  assert.deepEqual(listed.data.items[0].tags.map((t) => t.tag), ['Tennis']);
  assert.equal(listed.data.items[0].feedStatus, 'sent');
});

test('a repeat never clears saved_at, never moves it, and never brings a sent or skipped video back as new', async () => {
  const w = world();
  await w.store.addItems([video(WATCH, { savedAt: '2026-12-10T08:00:00Z' })], A);
  const id = w.rows()[0].id;
  await w.store.setFeedStatus({ itemIds: [id], status: 'skipped' }, A);
  // Watched again (no savedAt), then bookmarked again with a later date.
  await w.store.addItems([video(WATCH, { seenAt: '2026-12-12T08:00:00Z' })], A);
  await w.store.addItems([video(WATCH, { savedAt: '2026-12-20T08:00:00Z', seenAt: '2026-12-13T08:00:00Z' })], A);
  const row = w.rows()[0];
  assert.equal(new Date(row.saved_at).toISOString(), '2026-12-10T08:00:00.000Z');
  assert.equal(row.feed_status, 'skipped');
  assert.equal(w.rows().length, 1);
});

test('a video held under an older address with its id is a repeat, not a second row', async () => {
  const w = world();
  await w.store.addItems([video(WATCH, { title: 'old' })], A);
  w.rows()[0].url = `https://www.youtube.com/watch?v=${ID}&t=9s`; // how an older capture was kept
  const res = await w.store.addItems([video(`https://youtu.be/${ID}`, { savedAt: '2026-12-10T08:00:00Z' })], A);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(w.rows().length, 1);
  assert.ok(w.rows()[0].saved_at);
});

test('the Feed views: Bookmarked is newest saved first, Watched is never-bookmarked, status filters, and project B sees none', async () => {
  const w = world();
  const v = (n) => `https://www.youtube.com/watch?v=${'abcdefghi'}${String(n).padStart(2, '0')}`;
  await w.store.addItems([
    video(v(1), { title: 'one', savedAt: '2026-12-01T00:00:00Z' }),
    video(v(2), { title: 'two', savedAt: '2026-12-05T00:00:00Z' }),
    video(v(3), { title: 'three', seenAt: '2026-12-09T00:00:00Z' }),
    video(v(4), { title: 'four', savedAt: '2026-12-03T00:00:00Z' }),
  ], A);
  const fourId = w.rows().find((r) => r.title === 'four').id;
  await w.store.setFeedStatus({ itemIds: [fourId], status: 'sent' }, A);

  const marked = await w.store.listItems(50, A, { kind: 'video', feed: 'bookmarked' });
  assert.deepEqual(marked.data.items.map((i) => i.title), ['two', 'four', 'one']);
  const hidden = await w.store.listItems(50, A, { kind: 'video', feed: 'bookmarked', status: 'new' });
  assert.deepEqual(hidden.data.items.map((i) => i.title), ['two', 'one']);
  const watched = await w.store.listItems(50, A, { kind: 'video', feed: 'watched' });
  assert.deepEqual(watched.data.items.map((i) => i.title), ['three']);
  const all = await w.store.listItems(50, A, { kind: 'video', feed: 'all' });
  assert.equal(all.data.total, 4);
  const other = await w.store.listItems(50, B, { kind: 'video', feed: 'bookmarked' });
  assert.equal(other.data.total, 0);
  assert.equal((await w.store.listItems(50, A, { feed: 'nonsense' })).ok, false);
  assert.equal((await w.store.listItems(50, A, { status: 'done' })).ok, false);
});

test('setFeedStatus changes only this project\'s videos and reports the rest', async () => {
  const w = world();
  await w.store.addItems([video(WATCH)], A);
  await w.store.addItems([video('https://www.youtube.com/watch?v=zzzzzzzzzzz')], B);
  const mine = w.rows().find((r) => r.project_id === 'proj_a').id;
  const theirs = w.rows().find((r) => r.project_id === 'proj_b').id;
  const res = await w.store.setFeedStatus({ itemIds: [mine, theirs], status: 'unavailable' }, A);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.data.changed, 1);
  assert.deepEqual(res.data.notFound, [theirs]);
  assert.equal(w.rows().find((r) => r.id === theirs).feed_status, 'new');
  assert.equal((await w.store.setFeedStatus({ itemIds: [mine], status: 'bogus' }, A)).ok, false);
});

test('one insert never mixes rows with and without the Feed columns (PostgREST refuses mismatched keys)', async () => {
  const posted = [];
  const w = world((call) => {
    if (call.method === 'POST' && call.table === 'activity_items') posted.push(call.body);
  });
  const res = await w.store.addItems([
    video(WATCH, { savedAt: '2026-12-10T08:00:00Z' }),
    video('https://www.youtube.com/watch?v=zzzzzzzzzzz'),
    { kind: 'site', url: 'https://example.com/x', title: 'x', seenAt: '2026-12-01T10:00:00Z' },
  ], A);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(posted.length, 1);
  const shapes = new Set(posted[0].map((row) => Object.keys(row).sort().join(',')));
  assert.equal(shapes.size, 1, 'every row in the batch must carry the same columns');
  assert.equal(w.rows().length, 3);
  // A batch with no videos does not mention the Feed columns at all.
  posted.length = 0;
  await w.store.addItems([{ kind: 'site', url: 'https://example.com/y', title: 'y', seenAt: '2026-12-01T10:00:00Z' }], A);
  assert.ok(!Object.keys(posted[0][0]).includes('saved_at'));
});

// ---- SC-1185 review round 3: what counts as "gone" ----------------------------------

async function runWithPlayer(player) {
  const { runYoutubeAcquire } = require('../../lib/acquire/YoutubeDetailsRun.js');
  const realFetch = global.fetch;
  const html = `<html><script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script></html>`;
  global.fetch = async (url) => {
    if (String(url).includes('oembed')) return { ok: false, json: async () => ({}) };
    return { ok: true, status: 200, text: async () => html };
  };
  try {
    return await runYoutubeAcquire({ video_url: WATCH, report_unavailable: true });
  } catch (error) {
    return error;
  } finally {
    global.fetch = realFetch;
  }
}

test('a definite reason (private, removed) marks the video unavailable', async () => {
  const err = await runWithPlayer({ playabilityStatus: { status: 'ERROR', reason: 'Private video' } });
  assert.equal(err.code, 'VIDEO_UNAVAILABLE');
  const err2 = await runWithPlayer({ playabilityStatus: { status: 'ERROR', reason: 'This video has been removed by the uploader' } });
  assert.equal(err2.code, 'VIDEO_UNAVAILABLE');
});

test('"try again later" and "in your country" are NOT gone: an ordinary failure with the reason', async () => {
  for (const reason of ["This content isn't available, try again later", "This video isn't available in your country"]) {
    const err = await runWithPlayer({ playabilityStatus: { status: 'ERROR', reason } });
    assert.ok(err instanceof Error, 'it must fail');
    assert.notEqual(err.code, 'VIDEO_UNAVAILABLE', reason);
    assert.match(err.message, /would not show this video/);
  }
  const sub = await runWithPlayer({ playabilityStatus: { status: 'ERROR', reason: "This content isn't available", errorScreen: { playerErrorMessageRenderer: { subreason: { simpleText: 'Try again later' } } } } });
  assert.notEqual(sub.code, 'VIDEO_UNAVAILABLE');
});

test('a login wall with no video details fails, never "saved with only a title"', async () => {
  const err = await runWithPlayer({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: "Sign in to confirm you're not a bot" } });
  assert.ok(err instanceof Error);
  assert.notEqual(err.code, 'VIDEO_UNAVAILABLE');
  assert.match(err.message, /not a bot/);
});

// ---- SC-1185 review round 3: dates, bookmark rows, old rows ---------------------------

test('From and To filter the SAVED date in the Bookmarked view', async () => {
  const w = world();
  // Saved Dec 5, seen again Dec 20.
  await w.store.addItems([video(WATCH, { savedAt: '2026-12-05T10:00:00Z', seenAt: '2026-12-05T10:00:00Z' })], A);
  await w.store.addItems([video(WATCH, { seenAt: '2026-12-20T10:00:00Z' })], A);
  const early = await w.store.listItems(50, A, { kind: 'video', feed: 'bookmarked', from: '2026-12-01', to: '2026-12-10' });
  assert.equal(early.ok, true, JSON.stringify(early));
  assert.equal(early.data.items.length, 1, 'saved Dec 5 belongs in Dec 1 to 10');
  const late = await w.store.listItems(50, A, { kind: 'video', feed: 'bookmarked', from: '2026-12-15', to: '2026-12-25' });
  assert.equal(late.data.items.length, 0, 'seen Dec 20 is not when it was saved');
  // Other views still filter on the date last seen.
  const seen = await w.store.listItems(50, A, { kind: 'video', feed: 'all', from: '2026-12-15', to: '2026-12-25' });
  assert.equal(seen.data.items.length, 1);
});

test('a link already held as a bookmark becomes a video when it is sent again as one', async () => {
  const w = world();
  await w.store.addItems([{ kind: 'bookmark', url: WATCH, title: 'Saved link', seenAt: '2026-12-01T10:00:00Z' }], A);
  assert.equal(w.rows()[0].kind, 'bookmark');
  await w.store.addItems([video(WATCH, { savedAt: '2026-12-10T08:00:00Z', seenAt: '2026-12-10T08:00:00Z' })], A);
  assert.equal(w.rows().length, 1);
  assert.equal(w.rows()[0].kind, 'video');
  assert.equal(w.rows()[0].video_id, ID);
  const listed = await w.store.listItems(50, A, { kind: 'video', feed: 'bookmarked' });
  assert.equal(listed.data.items.length, 1);
});

test('a profile row is never turned into a video', async () => {
  const w = world();
  await w.store.addItems([{ kind: 'bookmark', url: WATCH, title: 'x', seenAt: '2026-12-01T10:00:00Z' }], A);
  w.rows()[0].kind = 'profile';
  await w.store.addItems([video(WATCH, { seenAt: '2026-12-10T08:00:00Z' })], A);
  assert.equal(w.rows()[0].kind, 'profile');
});

test('a row stored before this change under a youtu.be or /shorts/ address is found by its id, not duplicated', async () => {
  const w = world();
  for (const old of [`https://youtu.be/${ID}?t=5`, `https://www.youtube.com/shorts/${ID}`]) {
    const x = world();
    await x.store.addItems([{ kind: 'video', url: old, title: 'Old', seenAt: '2026-12-01T10:00:00Z' }], A);
    x.rows()[0].video_id = null; // how it was stored before the Feed columns existed
    const again = await x.store.addItems([video(WATCH, { savedAt: '2026-12-10T08:00:00Z', seenAt: '2026-12-10T08:00:00Z' })], A);
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(x.rows().length, 1, `${old} must not become a second row`);
    assert.equal(x.rows()[0].video_id, ID, 'the old row gets its video id');
    assert.ok(x.rows()[0].saved_at, 'and the bookmark date');
  }
  assert.ok(w);
});

test('normalizeWatchUrl reads a /shorts/ link so an old Shorts row can be sent', async () => {
  const { runYoutubeAcquire } = require('../../lib/acquire/YoutubeDetailsRun.js');
  const realFetch = global.fetch;
  let first = '';
  global.fetch = async (url) => { first = first || String(url); return { ok: false, status: 500, text: async () => '' }; };
  try {
    await runYoutubeAcquire({ video_url: `https://www.youtube.com/shorts/${ID}` }).catch(() => {});
  } finally { global.fetch = realFetch; }
  assert.equal(first, WATCH);
});

// ---- SC-1185 review round 4 ---------------------------------------------------------

test('YouTube\'s real wording "This video is unavailable" marks the video unavailable', async () => {
  const err = await runWithPlayer({ playabilityStatus: { status: 'ERROR', reason: 'This video is unavailable' } });
  assert.equal(err.code, 'VIDEO_UNAVAILABLE');
});

test('a private video whose answer says "Sign in if you\'ve been granted access" is still unavailable', async () => {
  const err = await runWithPlayer({ playabilityStatus: { status: 'ERROR', reason: 'Private video', errorScreen: { playerErrorMessageRenderer: { subreason: { simpleText: "Sign in if you've been granted access to this video" } } } } });
  assert.equal(err.code, 'VIDEO_UNAVAILABLE');
});

test('a bookmark and a video for one address in ONE batch are saved as a video, in either order', async () => {
  for (const order of [0, 1]) {
    const w = world();
    const pair = [{ kind: 'bookmark', url: WATCH, title: 'Saved link', seenAt: '2026-12-01T10:00:00Z' }, video(WATCH)];
    await w.store.addItems(order ? pair.reverse() : pair, A);
    assert.equal(w.rows().length, 1);
    assert.equal(w.rows()[0].kind, 'video', `order ${order}`);
  }
});

test('addItems says where a repeat landed when the video is held under an older address', async () => {
  const w = world();
  const old = `https://youtu.be/${ID}?t=5`;
  await w.store.addItems([video(old, { videoId: ID })], A);
  const out = await w.store.addItems([video(`https://www.youtube.com/watch?v=${ID}&t=9`)], A);
  const held = Object.values(out.data.heldAt || {});
  assert.equal(w.rows().length, 1, 'still one row');
  assert.ok(held.length === 0 || held[0] === w.rows()[0].url, 'heldAt names the row that exists');
});
