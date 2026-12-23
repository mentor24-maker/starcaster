'use strict';

/**
 * SC-1066 — the scheduled social sender claims each post before sending it.
 *
 * Runs the REAL store and the REAL publishStoredPost against an in-memory
 * database built from docs/SQL/011 (the table's own definition); only the
 * network call to Telegram is replaced, by a counter. Nothing is written
 * under data/.
 *
 *   1. two passes holding the same due post send it ONCE
 *   2. a post left on "publishing" past the limit becomes failed, with a
 *      reason, and the sender does not pick it up again
 *   3. one post throwing does not stop the next one
 *   4. the due read asks for due posts only, so a pile of newer rows cannot hide an old one
 */

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');

const SQL_FILE = path.join(__dirname, '..', '..', 'docs', 'SQL', '011_multitenancy_acquire_engage.sql');
const supabasePath = require.resolve('../../lib/supabase.js');
const telegramPath = require.resolve('../../lib/telegramClient.js');
const MODULES = [
  '../../lib/projectScope.js',
  '../../lib/promoteSocialStore.js',
  '../../routes/engage.js',
].map((p) => require.resolve(p));

const REAL_SUPABASE = require('../../lib/supabase.js');
const REAL_TELEGRAM = require('../../lib/telegramClient.js');

const ADMIN_REQ = { authUser: { id: 'u1', role: 'owner' }, cronPublish: false };

function setup({ send } = {}) {
  // Only this table's own definition, sliced out of the real file.
  const whole = fs.readFileSync(SQL_FILE, 'utf8');
  const start = whole.indexOf('create table if not exists public.engage_social_posts');
  const end = whole.indexOf(');', start) + 2;
  assert.ok(start >= 0 && end > start, 'the engage_social_posts definition is in the SQL file');
  const db = createFakeDb(parseSchemaText(whole.slice(start, end)));
  const sent = [];
  const realSupabase = require.cache[supabasePath];
  const realTelegram = require.cache[telegramPath];
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: {
      ...REAL_SUPABASE,
      isConfigured: () => true,
      tableConfig: () => ({ ...REAL_SUPABASE.tableConfig(), engageSocialPosts: 'engage_social_posts' }),
      sbQuery: db.sbQuery,
    },
  };
  require.cache[telegramPath] = {
    id: telegramPath, filename: telegramPath, loaded: true,
    exports: {
      ...REAL_TELEGRAM,
      sendMessage: async (text) => {
        sent.push(text);
        if (send) await send(text);
        return { ok: true, status: 200, data: { id: `m${sent.length}` } };
      },
    },
  };
  for (const p of MODULES) delete require.cache[p];
  const store = require('../../lib/promoteSocialStore.js');
  const engage = require('../../routes/engage.js');
  function restore() {
    if (realSupabase) require.cache[supabasePath] = realSupabase; else delete require.cache[supabasePath];
    if (realTelegram) require.cache[telegramPath] = realTelegram; else delete require.cache[telegramPath];
    for (const p of MODULES) delete require.cache[p];
  }
  return { db, store, engage, sent, restore };
}

const PAST = '2026-12-01T10:00:00.000Z';

async function seed(store, text, extra = {}) {
  const res = await store.createPost({ text, channel: 'telegram', status: 'scheduled', scheduledFor: PAST, ...extra }, null);
  return res;
}

test('two passes holding the same due post send it once', async () => {
  const t = setup();
  try {
    await seed(t.store, 'announcement');
    const [a] = await t.store.listDuePosts(null);
    const [b] = await t.store.listDuePosts(null); // a second pass read the same stale copy
    assert.equal(a.id, b.id);
    const [ra, rb] = await Promise.all([
      t.engage.publishStoredPost(a, ADMIN_REQ),
      t.engage.publishStoredPost(b, ADMIN_REQ),
    ]);
    assert.equal(t.sent.length, 1, 'the post went out exactly once');
    const winners = [ra, rb].filter((r) => r.ok);
    const skipped = [ra, rb].filter((r) => r.skipped);
    assert.equal(winners.length, 1);
    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].status, 409);
    const after = await t.store.getPost(a.id, null);
    assert.equal(after.status, 'published');
  } finally { t.restore(); }
});

test('a post already on "publishing" is never sent by a second caller', async () => {
  const t = setup();
  try {
    const created = await seed(t.store, 'in flight', { status: 'publishing' });
    const result = await t.engage.publishStoredPost(created, ADMIN_REQ);
    assert.equal(result.ok, false);
    assert.equal(result.skipped, true);
    assert.equal(t.sent.length, 0);
  } finally { t.restore(); }
});

test('a post stuck on "publishing" past the limit becomes failed with a reason, and is not resent', async () => {
  const t = setup();
  try {
    const stuck = (await seed(t.store, 'stuck', { status: 'publishing' }));
    const fresh = (await seed(t.store, 'fresh', { status: 'publishing' }));
    // age one of them past the limit directly in the table
    await t.db.sbQuery({
      method: 'PATCH', table: 'engage_social_posts', query: `id=eq.${stuck.id}`,
      body: { updated_at: '2026-12-16T08:00:00.000Z' },
    });
    const failed = await t.store.failStalePublishing(null, { nowIso: '2026-12-16T09:00:00.000Z' });
    assert.deepEqual(failed.map((p) => p.id), [stuck.id]);
    const afterStuck = await t.store.getPost(stuck.id, null);
    assert.equal(afterStuck.status, 'failed');
    assert.match(afterStuck.error, /may or may not have gone out/);
    assert.match(afterStuck.error, /Nothing was resent/);
    assert.equal((await t.store.getPost(fresh.id, null)).status, 'publishing', 'a recent one is left alone');
    assert.equal((await t.store.listDuePosts(null)).length, 0, 'the sender does not pick a failed post up');
    assert.equal(t.sent.length, 0);
  } finally { t.restore(); }
});

test('a throw on post 1 does not stop post 2 from going out', async () => {
  const t = setup({
    send: async (text) => { if (text === 'first') throw new Error('network blew up'); },
  });
  try {
    await seed(t.store, 'first', { scheduledFor: '2026-12-01T10:00:00.000Z' });
    await seed(t.store, 'second', { scheduledFor: '2026-12-01T11:00:00.000Z' });
    // Drive the real route handler the way the cron does.
    const results = await runPublishDue(t);
    assert.deepEqual(results.map((r) => [r.ok]), [[false], [true]]);
    assert.deepEqual(t.sent, ['first', 'second'], 'the second post was still sent');
    const posts = await t.store.listPosts(null);
    const first = posts.find((p) => p.text === 'first');
    assert.equal(first.status, 'failed', 'the thrown post is not left on publishing');
    assert.match(first.error, /network blew up/);
    assert.equal(posts.find((p) => p.text === 'second').status, 'published');
  } finally { t.restore(); }
});

test('the due read asks for due posts only, so newer rows cannot hide an old one', async () => {
  const t = setup();
  try {
    const old = (await seed(t.store, 'oldest', { scheduledFor: '2026-01-01T00:00:00.000Z' }));
    for (let i = 0; i < 4; i += 1) {
      await seed(t.store, `later ${i}`, { scheduledFor: '2099-01-01T00:00:00.000Z' });
      await seed(t.store, `done ${i}`, { status: 'published' });
    }
    for (let i = 0; i < 3; i += 1) {
      await seed(t.store, `also due ${i}`, { scheduledFor: `2026-12-0${i + 2}T00:00:00.000Z` });
    }
    const due = await t.store.listDuePosts(null, '2026-12-16T09:00:00.000Z');
    assert.equal(due.length, 4, 'every due post is found, none of the later or finished ones');
    assert.equal(due[0].id, old.id, 'oldest first');
    const reads = t.db.calls.filter((c) => c.method === 'GET' && /status=eq\.scheduled/.test(c.query || ''));
    assert.ok(reads.length >= 1, 'the read filters on status in the database, not afterwards');
    assert.match(reads[0].query, /scheduled_for=lte\..*order=scheduled_for\.asc/, 'due-by-time, oldest first');
    assert.ok(reads.every((c) => !/limit=5000/.test(c.query)));
  } finally { t.restore(); }
});

test('a throw before this pass claims a post leaves another pass\'s in-flight send alone', async () => {
  const t = setup();
  try {
    const created = await seed(t.store, 'held elsewhere');
    const stale = await t.store.getPost(created.id, null); // this pass read it as scheduled
    // another pass claims it and is mid-send
    await t.store.claimPost(created.id, ['scheduled'], { status: 'publishing', error: '' }, null);
    const realClaim = t.store.claimPost;
    const realDue = t.store.listDuePosts;
    t.store.listDuePosts = async () => [stale];
    t.store.claimPost = async (id, from, patch, ...rest) => {
      if (patch.status === 'publishing') throw new Error('refused before this pass claimed');
      return realClaim(id, from, patch, ...rest);
    };
    const results = await runPublishDue(t);
    t.store.claimPost = realClaim; t.store.listDuePosts = realDue;
    assert.deepEqual(results.map((r) => r.ok), [false]);
    assert.equal(t.sent.length, 0);
    assert.equal((await t.store.getPost(created.id, null)).status, 'publishing', 'the other pass still holds it');
  } finally { t.restore(); }
});

test('a refusal never overwrites a post another pass changed after this one read it', async () => {
  const t = setup();
  try {
    const created = await seed(t.store, 'unsupported channel', { channel: 'tiktok' });
    const stale = await t.store.getPost(created.id, null);
    await t.store.claimPost(created.id, ['scheduled'], { status: 'published', error: '' }, null);
    const result = await t.engage.publishStoredPost(stale, ADMIN_REQ);
    assert.equal(result.skipped, true);
    assert.equal((await t.store.getPost(created.id, null)).status, 'published', 'the refusal did not land');
  } finally { t.restore(); }
});

test('the publish-due route fails a stuck "publishing" post and does not resend it', async () => {
  const t = setup();
  try {
    const stuck = await seed(t.store, 'stuck via route', { status: 'publishing' });
    await t.db.sbQuery({
      method: 'PATCH', table: 'engage_social_posts', query: `id=eq.${stuck.id}`,
      body: { updated_at: '2020-01-01T00:00:00.000Z' },
    });
    await runPublishDue(t);
    const after = await t.store.getPost(stuck.id, null);
    assert.equal(after.status, 'failed');
    assert.match(after.error, /Nothing was resent/);
    assert.equal(t.sent.length, 0);
  } finally { t.restore(); }
});

async function runPublishDue(t) {
  const out = {};
  const res = {
    statusCode: 0, headers: {},
    setHeader() {}, writeHead(code) { this.statusCode = code; },
    end(body) { out.body = body; },
  };
  const req = {
    method: 'POST', url: '/api/promote/social/posts/publish-due', headers: {},
    cronPublish: true, authUser: null,
  };
  const handled = await t.engage.handle(req, res, '/api/promote/social/posts/publish-due', 'POST');
  assert.ok(handled !== false);
  const parsed = JSON.parse(out.body);
  return (parsed.data || parsed).processed;
}

test('Publish Now on a LinkedIn or YouTube draft is refused in plain words and the post stays a draft (SC-1146)', async () => {
  const t = setup();
  try {
    for (const channel of ['linkedin', 'youtube']) {
      const created = await seed(t.store, 'post by hand', { channel, status: 'draft', scheduledFor: '' });
      const result = await t.engage.publishStoredPost(created, ADMIN_REQ);
      assert.equal(result.ok, false);
      assert.equal(result.status, 400);
      assert.match(result.error, /cannot send (LinkedIn|YouTube) posts.*stays a draft/);
      const after = await t.store.getPost(created.id, null);
      assert.equal(after.status, 'draft', 'not marked failed');
      assert.equal(after.error || '', '');
    }
    assert.equal(t.sent.length, 0);
  } finally { t.restore(); }
});

test('the scheduled sender puts a scheduled LinkedIn post back to a draft and does not pick it up again (SC-1146)', async () => {
  const t = setup();
  try {
    const created = await seed(t.store, 'post by hand', { channel: 'linkedin', status: 'scheduled', scheduledFor: new Date(Date.now() - 60000).toISOString() });
    for (let pass = 0; pass < 3; pass++) await runPublishDue(t);
    const after = await t.store.getPost(created.id, null);
    assert.equal(after.status, 'draft');
    assert.equal(after.scheduledFor || '', '');
    const again = await runPublishDue(t);
    assert.equal(again.filter((r) => r.id === created.id).length, 0, 'not due any more');
    assert.equal(t.sent.length, 0);
  } finally { t.restore(); }
});

test('Clone on a LinkedIn or YouTube post makes a plain draft with no time (SC-1146)', async () => {
  const t = setup();
  try {
    const source = await seed(t.store, 'post by hand', { channel: 'youtube', status: 'draft', scheduledFor: '' });
    const out = {};
    const res = { statusCode: 0, setHeader() {}, writeHead(c) { this.statusCode = c; }, end(b) { out.body = b; } };
    const url = `/api/promote/social/posts/${source.id}/clone`;
    await t.engage.handle({ method: 'POST', url, headers: {}, ...ADMIN_REQ }, res, url, 'POST');
    const parsed = JSON.parse(out.body);
    const post = (parsed.data || parsed).post;
    assert.equal(post.status, 'draft');
    assert.equal(post.scheduledFor || '', '');
  } finally { t.restore(); }
});
