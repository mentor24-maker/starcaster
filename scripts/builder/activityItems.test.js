'use strict';

/**
 * SC-1134 (slice 2 of SC-1133) — the activity list's store and routes: listing
 * and filtering, adding without duplicates, editing, deleting, and tags.
 *
 * The fake database reads its schema from docs/SQL/activity_items_setup.sql, so
 * dropping a tenant column or the unique URL index from the SQL fails here
 * (landmine 12), and every assertion reads the TABLES, not the store's answer.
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
const routePath = require.resolve('../../routes/activityItems.js');

const A = { projectId: 'proj_a', userId: 'dane' };
const B = { projectId: 'proj_b', userId: 'ann' };

/** A fresh database. `refuse` makes the next calls on a table fail, like a database that said no. */
function world() {
  const sql = ['activity_items_setup.sql', 'social_contacts_setup.sql']
    .map((f) => fs.readFileSync(path.join(ROOT, 'docs', 'SQL', f), 'utf8')).join('\n');
  const db = createFakeDb(parseSchemaText(sql));
  const refusing = new Set();
  const sbQuery = async (call) => {
    const key = `${call.method || 'GET'} ${call.table}`;
    if (refusing.has(key)) {
      return { ok: false, status: 500, error: 'the database refused that write' };
    }
    const res = await db.sbQuery(call);
    // Like PostgREST: an offset past the last matching row is a 416, not an empty page.
    const offset = Number(/(?:^|&)offset=(\d+)/.exec(String(call.query || ''))?.[1] || 0);
    if (res.ok && call.table === 'activity_items' && offset > 0 && Array.isArray(res.data) && !res.data.length) {
      return { ok: false, status: 416, error: 'Requested range not satisfiable' };
    }
    // Like the real database (max_rows = 1000): a read never returns more than
    // 1,000 rows, whatever `limit=` asks for.
    if (res.ok && (call.method || 'GET') === 'GET' && Array.isArray(res.data) && res.data.length > 1000) {
      return { ...res, data: res.data.slice(0, 1000) };
    }
    return res;
  };
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: {
      isConfigured: () => true,
      tableConfig: () => ({ socialContacts: 'social_contacts', activityItems: 'activity_items', activityTags: 'activity_tags', activityItemTags: 'activity_item_tags' }),
      sbQuery,
    },
  };
  for (const p of [scopePath, storePath, routePath]) delete require.cache[p];
  const store = require('../../lib/activityItemsStore.js');
  return {
    db, store,
    items: () => db.data.get('activity_items'),
    tags: () => db.data.get('activity_tags'),
    pairs: () => db.data.get('activity_item_tags'),
    contacts: () => db.data.get('social_contacts'),
    refuse: (method, table) => refusing.add(`${method} ${table}`),
    calls: db.calls,
  };
}

const item = (url, extra = {}) => ({ kind: 'site', url, title: url, seenAt: '2026-12-01T10:00:00Z', ...extra });

async function seed(w, scope = A) {
  const out = await w.store.addItems([
    item('https://example.com/a', { kind: 'video', title: 'Alpha video', seenAt: '2026-12-01T10:00:00Z' }),
    item('https://example.com/b', { kind: 'site', title: 'Beta site', seenAt: '2026-12-02T10:00:00Z' }),
    item('https://example.com/c', { kind: 'bookmark', title: 'Gamma bookmark', seenAt: '2026-12-03T10:00:00Z' }),
    item('https://example.com/d', { kind: 'profile', title: 'Delta profile', seenAt: '2026-12-04T10:00:00Z' }),
  ], scope);
  assert.equal(out.ok, true, JSON.stringify(out));
  return out.data;
}

// ── Tenancy ───────────────────────────────────────────────────────────────

test('listing in project A never returns project B\'s items, tags or tag pairings', async () => {
  const w = world();
  await seed(w, A);
  await w.store.addItems([item('https://example.com/b-only', { title: 'Bee' })], B);
  const tagged = await w.store.changeTags({ itemIds: w.items().map((r) => r.id), add: ['Secret'] }, B);
  assert.equal(tagged.ok, true, JSON.stringify(tagged));

  const listA = await w.store.listItems(100, A, {});
  assert.equal(listA.data.total, 4);
  assert.ok(listA.data.items.every((i) => i.url !== 'https://example.com/b-only'));
  assert.ok(listA.data.items.every((i) => i.tags.length === 0), 'B\'s tag must not show on A\'s items');
  const listB = await w.store.listItems(100, B, {});
  assert.deepEqual(listB.data.items.map((i) => i.url), ['https://example.com/b-only']);
  assert.deepEqual((await w.store.listTags(100, A)).data, []);
  assert.deepEqual((await w.store.listTags(100, B)).data.map((t) => t.tag), ['Secret']);
});

test('every row is written with BOTH tenant columns', async () => {
  const w = world();
  await seed(w);
  await w.store.changeTags({ itemIds: w.items().map((r) => r.id), add: ['Hot'] }, A);
  for (const row of [...w.items(), ...w.tags(), ...w.pairs()]) {
    assert.equal(row.project_id, 'proj_a');
    assert.equal(row.owner_user_id, 'dane');
  }
});

test('REFUSED: the scope in the limit position (the tenant leak) and no project at all', async () => {
  const w = world();
  await seed(w);
  const leak = await w.store.listItems(A);
  assert.equal(leak.ok, false);
  assert.match(leak.error, /limit must be a number/);
  const none = await w.store.listItems(100, null, {});
  assert.equal(none.ok, false);
  assert.match(none.error, /No project is selected/);
  assert.equal((await w.store.addItems([item('https://x.test/')], {})).ok, false);
});

test('another project cannot edit, delete or tag my item', async () => {
  const w = world();
  await seed(w);
  const mine = w.items()[0];
  assert.equal((await w.store.updateItem(mine.id, { title: 'stolen' }, B)).status, 404);
  assert.equal((await w.store.deleteItem(mine.id, B)).status, 404);
  const tag = await w.store.changeTags({ itemIds: [mine.id], add: ['Nope'] }, B);
  assert.equal(tag.status, 404);
  assert.equal(w.items().length, 4);
  assert.equal(w.items()[0].title, mine.title);
  assert.equal(w.pairs().length, 0);
});

// ── Adding without duplicates ─────────────────────────────────────────────

test('adding the same URL twice leaves ONE row with the newer title and date', async () => {
  const w = world();
  await w.store.addItems([item('https://example.com/p', { title: 'Old title', seenAt: '2026-12-01T00:00:00Z' })], A);
  const first = w.items()[0];
  const again = await w.store.addItems([item('https://example.com/p', { title: 'New title', seenAt: '2026-12-09T00:00:00Z' })], A);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.data.added, 0);
  assert.equal(again.data.updated, 1);
  assert.equal(w.items().length, 1);
  const row = w.items()[0];
  assert.equal(row.id, first.id);
  assert.equal(row.title, 'New title');
  assert.equal(new Date(row.last_seen_at).toISOString(), '2026-12-09T00:00:00.000Z');
  assert.equal(new Date(row.first_seen_at).toISOString(), '2026-12-01T00:00:00.000Z', 'first seen never moves');
});

test('a repeat never rewrites the kind, the notes or the tags', async () => {
  const w = world();
  await w.store.addItems([item('https://example.com/p', { kind: 'profile' })], A);
  const id = w.items()[0].id;
  await w.store.updateItem(id, { notes: 'call her' }, A);
  await w.store.changeTags({ itemIds: [id], add: ['Warm'] }, A);
  await w.store.addItems([item('https://example.com/p', { kind: 'site', title: 'Fresh', seenAt: '2026-12-20T00:00:00Z' })], A);
  const row = w.items()[0];
  assert.equal(row.kind, 'profile');
  assert.equal(row.notes, 'call her');
  assert.equal(w.pairs().length, 1);
});

test('an OLDER sighting of a known URL is left alone and reported as unchanged', async () => {
  const w = world();
  await w.store.addItems([item('https://example.com/p', { title: 'Current', seenAt: '2026-12-10T00:00:00Z' })], A);
  const out = await w.store.addItems([item('https://example.com/p', { title: 'Stale', seenAt: '2026-11-01T00:00:00Z' })], A);
  assert.equal(out.data.updated, 0);
  assert.equal(out.data.unchanged, 1);
  assert.equal(w.items()[0].title, 'Current');
});

test('the same address written two ways in one batch is one row; a blank title never replaces a real one', async () => {
  const w = world();
  const out = await w.store.addItems([
    item('HTTPS://Example.com/p#top', { title: 'Real title', seenAt: '2026-12-01T00:00:00Z' }),
    item('https://example.com/p', { title: '', seenAt: '2026-12-05T00:00:00Z' }),
  ], A);
  assert.equal(out.data.added, 1);
  assert.equal(out.data.repeatsInBatch, 1);
  assert.equal(w.items().length, 1);
  assert.equal(w.items()[0].title, 'Real title');
  assert.equal(new Date(w.items()[0].last_seen_at).toISOString(), '2026-12-05T00:00:00.000Z');
});

test('REFUSED items are named with a reason, and the good ones still land', async () => {
  const w = world();
  const out = await w.store.addItems([
    item('https://example.com/ok'),
    item('javascript:alert(1)'),
    item('chrome://settings'),
    { kind: 'site', url: '' },
    { kind: 'movie', url: 'https://example.com/m' },
    item('https://example.com/dated', { seenAt: 'not a date' }),
    'not an object',
  ], A);
  assert.equal(out.ok, true);
  assert.equal(out.data.added, 1);
  assert.deepEqual(out.data.refused.map((r) => r.index), [1, 2, 3, 4, 5, 6]);
  assert.match(out.data.refused[0].reason, /only http and https/);
  assert.match(out.data.refused[3].reason, /kind must be one of/);
  assert.match(out.data.refused[4].reason, /not a date/);
  assert.equal(w.items().length, 1);
});

test('REFUSED: an empty batch, a non-list, and a batch over the cap', async () => {
  const w = world();
  assert.equal((await w.store.addItems([], A)).ok, false);
  assert.equal((await w.store.addItems('x', A)).ok, false);
  const big = Array.from({ length: w.store.MAX_BATCH + 1 }, (_, i) => item(`https://example.com/${i}`));
  const out = await w.store.addItems(big, A);
  assert.equal(out.ok, false);
  assert.match(out.error, /at most/);
  assert.equal(w.items().length, 0);
});

// ── A database that says no is an error, never a 200 (landmine 15) ───────

test('a refused insert returns an error envelope and writes nothing', async () => {
  const w = world();
  w.refuse('POST', 'activity_items');
  const out = await w.store.addItems([item('https://example.com/a')], A);
  assert.equal(out.ok, false);
  assert.equal(out.status, 500);
  assert.match(out.error, /refused/);
  assert.equal(w.items().length, 0);
});

test('a refused repeat-update returns an error, not a count of updates', async () => {
  const w = world();
  await seed(w);
  w.refuse('PATCH', 'activity_items');
  const out = await w.store.addItems([item('https://example.com/a', { seenAt: '2026-12-30T00:00:00Z' })], A);
  assert.equal(out.ok, false);
  assert.match(out.error, /sending the same batch again is safe/);
});

test('a refused tag write and a refused edit are errors too', async () => {
  const w = world();
  await seed(w);
  const id = w.items()[0].id;
  w.refuse('POST', 'activity_item_tags');
  assert.equal((await w.store.changeTags({ itemIds: [id], add: ['X'] }, A)).ok, false);
  w.refuse('PATCH', 'activity_items');
  assert.equal((await w.store.updateItem(id, { title: 'T' }, A)).ok, false);
});

// ── Listing, filters, paging ──────────────────────────────────────────────

test('newest first, paged, with a true total and hasMore', async () => {
  const w = world();
  await seed(w);
  const one = await w.store.listItems(2, A, {});
  assert.deepEqual(one.data.items.map((i) => i.title), ['Delta profile', 'Gamma bookmark']);
  assert.equal(one.data.total, 4);
  assert.equal(one.data.hasMore, true);
  const two = await w.store.listItems(2, A, { offset: 2 });
  assert.deepEqual(two.data.items.map((i) => i.title), ['Beta site', 'Alpha video']);
  assert.equal(two.data.hasMore, false);
});

test('filter by kind, by date range (a bare end date includes that day), and by text', async () => {
  const w = world();
  await seed(w);
  const titles = async (filters) => (await w.store.listItems(100, A, filters)).data.items.map((i) => i.title);
  assert.deepEqual(await titles({ kind: 'video' }), ['Alpha video']);
  assert.deepEqual(await titles({ from: '2026-12-02', to: '2026-12-03' }), ['Gamma bookmark', 'Beta site']);
  assert.deepEqual(await titles({ q: 'gamma' }), ['Gamma bookmark'], 'title search ignores case');
  assert.deepEqual(await titles({ q: 'example.com/d' }), ['Delta profile'], 'URL search');
  assert.deepEqual(await titles({ q: 'a', kind: 'video' }), ['Alpha video'], 'filters combine');
  const bad = await w.store.listItems(100, A, { kind: 'movie' });
  assert.equal(bad.ok, false);
  assert.equal((await w.store.listItems(100, A, { from: 'soon' })).ok, false);
});

test('a search cannot rewrite the query, and a project filter survives it', async () => {
  const w = world();
  await seed(w);
  await w.store.addItems([item('https://example.com/b-only', { title: 'Alpha elsewhere' })], B);
  const out = await w.store.listItems(100, A, { q: 'x),project_id.neq.zzz,(title.ilike.*' });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.data.total, 0);
  const alpha = await w.store.listItems(100, A, { q: 'alpha' });
  assert.deepEqual(alpha.data.items.map((i) => i.title), ['Alpha video'], 'B\'s "Alpha elsewhere" never appears');
});

test('an empty answer says why', async () => {
  const w = world();
  assert.match((await w.store.listItems(100, A, {})).data.notice, /no activity items yet/);
  await seed(w);
  assert.match((await w.store.listItems(100, A, { q: 'zzz' })).data.notice, /No items match/);
  assert.match((await w.store.listItems(100, A, { tag: 'Ghost' })).data.notice, /no tag "Ghost"/);
});

// ── Tags ──────────────────────────────────────────────────────────────────

test('tagging 3 items at once tags all 3 and reads back; filtering by the tag returns only them', async () => {
  const w = world();
  await seed(w);
  const ids = w.items().slice(0, 3).map((r) => r.id);
  const out = await w.store.changeTags({ itemIds: ids, add: ['Outreach'] }, A);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.data.tagged, 3);
  assert.equal(w.pairs().length, 3, 'the table holds 3 pairings');
  assert.equal(w.tags().length, 1);
  assert.ok(out.data.items.every((i) => i.tags.map((t) => t.tag).join() === 'Outreach'));

  const byName = await w.store.listItems(100, A, { tag: 'outreach' });
  assert.equal(byName.data.total, 3);
  assert.deepEqual(byName.data.items.map((i) => i.id).sort(), [...ids].sort());
  assert.ok(byName.data.items.every((i) => i.tags[0].tag === 'Outreach'));
  const byId = await w.store.listItems(100, A, { tag: w.tags()[0].id, kind: 'video' });
  assert.deepEqual(byId.data.items.map((i) => i.title), ['Alpha video'], 'tag filter combines with other filters');
  const paged = await w.store.listItems(2, A, { tag: 'Outreach', offset: 2 });
  assert.equal(paged.data.items.length, 1);
  assert.equal(paged.data.total, 3);
});

test('tagging twice is idempotent; removing a tag takes only that pairing', async () => {
  const w = world();
  await seed(w);
  const ids = w.items().slice(0, 2).map((r) => r.id);
  await w.store.changeTags({ itemIds: ids, add: ['One', 'Two'] }, A);
  assert.equal(w.pairs().length, 4);
  const again = await w.store.changeTags({ itemIds: ids, add: ['one'] }, A);
  assert.equal(again.data.tagged, 0);
  assert.equal(again.data.alreadyTagged, 2);
  assert.equal(w.tags().length, 2, 'case does not make a second tag');
  const off = await w.store.changeTags({ itemIds: [ids[0]], remove: ['One'] }, A);
  assert.equal(off.data.untagged, 1);
  assert.equal(w.pairs().length, 3);
  assert.deepEqual(off.data.items[0].tags.map((t) => t.tag), ['Two']);
  const ghost = await w.store.changeTags({ itemIds: [ids[0]], remove: ['Nothing'] }, A);
  assert.deepEqual(ghost.data.unknownTags, ['Nothing']);
});

test('the registry: create is idempotent, rename refuses a clash, delete removes the pairings', async () => {
  const w = world();
  await seed(w);
  const a = await w.store.createTag({ tag: '  Hot   Lead ' }, A);
  assert.equal(a.status, 201);
  assert.equal(a.data.tag, 'Hot Lead');
  const dup = await w.store.createTag({ tag: 'hot lead' }, A);
  assert.equal(dup.existed, true);
  assert.equal(dup.data.id, a.data.id);
  assert.equal(w.tags().length, 1);
  assert.equal((await w.store.createTag({ tag: '   ' }, A)).ok, false);
  assert.equal((await w.store.createTag({ tag: 'x'.repeat(61) }, A)).ok, false);

  const cold = await w.store.createTag({ tag: 'Cold' }, A);
  const clash = await w.store.renameTag(cold.data.id, { tag: 'HOT LEAD' }, A);
  assert.equal(clash.status, 409);
  assert.match(clash.error, /already has a tag called "Hot Lead"/);
  const ok = await w.store.renameTag(cold.data.id, { tag: 'Frozen' }, A);
  assert.equal(ok.data.tag, 'Frozen');
  assert.ok(w.tags().some((t) => t.tag === 'Frozen'));
  assert.equal((await w.store.renameTag(cold.data.id, { tag: 'Anything' }, B)).status, 404);

  const ids = w.items().map((r) => r.id);
  await w.store.changeTags({ itemIds: ids, add: ['Hot Lead'] }, A);
  assert.equal(w.pairs().length, 4);
  const gone = await w.store.deleteTag(a.data.id, A);
  assert.equal(gone.data.removedFromItems, 4);
  assert.equal(w.pairs().length, 0);
  assert.equal(w.tags().some((t) => t.id === a.data.id), false);
  assert.equal(w.items().length, 4, 'deleting a tag never deletes items');
  assert.equal((await w.store.deleteTag(a.data.id, A)).status, 404);
  assert.equal((await w.store.deleteTag('not-an-id', A)).ok, false);
});

// ── Editing and deleting ──────────────────────────────────────────────────

test('edit changes title and notes and is read back; an empty title is refused', async () => {
  const w = world();
  await seed(w);
  const id = w.items()[0].id;
  const out = await w.store.updateItem(id, { title: '  New   name ', notes: 'follow up' }, A);
  assert.equal(out.data.title, 'New name');
  assert.equal(w.items().find((r) => r.id === id).notes, 'follow up');
  assert.equal(w.items().find((r) => r.id === id).url, 'https://example.com/a', 'the URL is not editable');
  assert.equal((await w.store.updateItem(id, { title: '   ' }, A)).ok, false);
  assert.equal((await w.store.updateItem(id, {}, A)).ok, false);
  assert.equal((await w.store.updateItem('nope', { title: 'x' }, A)).ok, false);
});

test('deleting an item removes it and its pairings, and nothing else', async () => {
  const w = world();
  await seed(w);
  const [first, second] = w.items();
  await w.store.changeTags({ itemIds: [first.id, second.id], add: ['T'] }, A);
  const out = await w.store.deleteItem(first.id, A);
  assert.equal(out.ok, true);
  assert.equal(w.items().length, 3);
  assert.equal(w.pairs().length, 1);
  assert.equal(w.pairs()[0].item_id, second.id);
  assert.equal(w.tags().length, 1, 'the tag stays in the registry');
  assert.equal((await w.store.deleteItem(first.id, A)).status, 404);
});

test('REFUSED: tagging with bad input', async () => {
  const w = world();
  await seed(w);
  const id = w.items()[0].id;
  assert.equal((await w.store.changeTags({ itemIds: [], add: ['x'] }, A)).ok, false);
  assert.equal((await w.store.changeTags({ itemIds: ['abc'], add: ['x'] }, A)).ok, false);
  assert.equal((await w.store.changeTags({ itemIds: [id] }, A)).ok, false);
  const missing = await w.store.changeTags({ itemIds: [id, '00000000-0000-4000-8000-000000000000'], add: ['x'] }, A);
  assert.equal(missing.ok, true);
  assert.deepEqual(missing.data.notFound, ['00000000-0000-4000-8000-000000000000']);
});

test('a repeat URL in one batch keeps the channel the earlier copy had (SC-1134 rework)', async () => {
  const w = world();
  await w.store.addItems([
    item('https://example.com/v', { kind: 'video', channelName: 'Veritasium', channelUrl: 'https://youtube.com/@veritasium', source: 'youtube', seenAt: '2026-12-01T00:00:00Z' }),
    item('https://example.com/v', { kind: 'video', channelName: '', channelUrl: '', source: '', seenAt: '2026-12-02T00:00:00Z' }),
  ], A);
  assert.equal(w.items().length, 1);
  assert.equal(w.items()[0].channel_name, 'Veritasium');
  assert.equal(w.items()[0].channel_url, 'https://youtube.com/@veritasium');
  assert.equal(w.items()[0].source, 'youtube');
  assert.equal(new Date(w.items()[0].last_seen_at).toISOString(), '2026-12-02T00:00:00.000Z');
});

test('a channel link that is not http(s) is never saved', async () => {
  const w = world();
  const out = await w.store.addItems([
    item('https://example.com/a', { channelUrl: 'javascript:alert(1)' }),
    item('https://example.com/b', { channelUrl: 'https://youtube.com/@ok' }),
  ], A);
  assert.equal(out.ok, true);
  const row = (url) => w.items().find((r) => r.url === url);
  assert.equal(row('https://example.com/a').channel_url, '');
  assert.equal(row('https://example.com/b').channel_url, 'https://youtube.com/@ok');
});

test('a bare from/to date is a Mountain day, so 11:30 PM Mountain on the 31st is on the 31st', async () => {
  const w = world();
  // 2026-12-31 11:30 PM MST = 2027-01-01 06:30 UTC; 2026-12-31 12:30 AM MST = 07:30 UTC.
  await w.store.addItems([
    item('https://example.com/late', { title: 'late', seenAt: '2027-01-01T06:30:00Z' }),
    item('https://example.com/early', { title: 'early', seenAt: '2026-12-31T07:30:00Z' }),
    item('https://example.com/before', { title: 'before', seenAt: '2026-12-31T06:30:00Z' }),
    item('https://example.com/after', { title: 'after', seenAt: '2027-01-01T07:30:00Z' }),
  ], A);
  const titles = async (f) => (await w.store.listItems(100, A, f)).data.items.map((i) => i.title).sort();
  assert.deepEqual(await titles({ from: '2026-12-31', to: '2026-12-31' }), ['early', 'late']);
  assert.deepEqual(await titles({ from: '2026-12-31', to: '2026-12-31', tz: 'UTC' }), ['before', 'early']);
  assert.equal((await w.store.listItems(100, A, { to: '2026-12-31', tz: 'Not/AZone' })).ok, false);
});

test('adding tags: one bad name leaves NO new tag behind', async () => {
  const w = world();
  await seed(w);
  const id = w.items()[0].id;
  const out = await w.store.changeTags({ itemIds: [id], add: ['newtag', ''] }, A);
  assert.equal(out.ok, false);
  assert.equal(w.tags().length, 0, 'nothing was created');
  assert.equal(w.pairs().length, 0);
});

// ── The routes ────────────────────────────────────────────────────────────

function fakeRes() {
  return { status: 0, body: null, set statusCode(s) { this.status = s; }, setHeader() {}, end(b) { this.body = b ? JSON.parse(b) : null; } };
}
function fakeReq(url, method, project, body) {
  return {
    url, method, headers: { 'content-type': 'application/json', host: 'localhost' },
    authUser: { id: 'dane' },
    projectContext: project ? { project: { id: project } } : null,
    socket: { remoteAddress: '127.0.0.1' },
    ...(body === undefined ? {} : { body }),
  };
}

test('routes: add, list with filters, tag, edit and delete over HTTP-shaped calls', async () => {
  const w = world();
  const route = require('../../routes/activityItems.js');
  const call = async (method, url, project, body) => {
    const res = fakeRes();
    const handled = await route.handle(fakeReq(url, method, project, body), res, url.split('?')[0], method);
    assert.equal(handled, true, `${method} ${url} was not handled`);
    return res;
  };

  const added = await call('POST', '/api/activity-items', 'proj_a', { items: [item('https://example.com/r', { kind: 'video', title: 'Route video' })] });
  assert.equal(added.status, 200);
  assert.equal(added.body.ok, true, JSON.stringify(added.body));
  assert.equal(added.body.data.added, 1);

  const single = await call('POST', '/api/activity-items', 'proj_a', item('https://example.com/s', { kind: 'site' }));
  assert.equal(single.body.data.added, 1, 'one bare item is accepted');

  const listed = await call('GET', '/api/activity-items?kind=video', 'proj_a');
  assert.equal(listed.body.ok, true);
  assert.deepEqual(listed.body.data.items.map((i) => i.title), ['Route video']);
  const theirs = await call('GET', '/api/activity-items', 'proj_b');
  assert.equal(theirs.body.data.total, 0);

  const id = listed.body.data.items[0].id;
  const tagged = await call('POST', '/api/activity-items/tags', 'proj_a', { itemIds: [id], add: ['Route'] });
  assert.equal(tagged.body.data.tagged, 1);
  const tagList = await call('GET', '/api/activity-tags', 'proj_a');
  assert.deepEqual(tagList.body.data.map((t) => t.tag), ['Route']);
  const renamed = await call('PATCH', `/api/activity-tags/${tagList.body.data[0].id}`, 'proj_a', { tag: 'Renamed' });
  assert.equal(renamed.body.data.tag, 'Renamed');
  const edited = await call('PATCH', `/api/activity-items/${id}`, 'proj_a', { notes: 'hi' });
  assert.equal(edited.body.data.notes, 'hi');

  const bad = await call('PATCH', `/api/activity-items/${id}`, 'proj_a', {});
  assert.equal(bad.status, 400);
  assert.equal(bad.body.ok, false);
  const gone = await call('DELETE', `/api/activity-items/${id}`, 'proj_a');
  assert.equal(gone.body.ok, true);
  assert.equal(w.items().length, 1);
  assert.equal((await call('DELETE', `/api/activity-tags/${tagList.body.data[0].id}`, 'proj_a')).body.ok, true);
  assert.equal((await call('PUT', '/api/activity-items', 'proj_a', {})).status, 405);
  assert.equal((await call('GET', '/api/activity-items/a/b', 'proj_a')).status, 404);
  assert.equal(await route.handle(fakeReq('/api/other', 'GET', 'proj_a'), fakeRes(), '/api/other', 'GET'), false);
});

test('routes: a database refusal reaches the caller as an error status, not a 200', async () => {
  const w = world();
  const route = require('../../routes/activityItems.js');
  w.refuse('POST', 'activity_items');
  const res = fakeRes();
  await route.handle(fakeReq('/api/activity-items', 'POST', 'proj_a', { items: [item('https://example.com/z')] }), res, '/api/activity-items', 'POST');
  assert.equal(res.status, 500);
  assert.equal(res.body.ok, false);
});

test('the routes are registered, and kept away from a client site admin', () => {
  const index = fs.readFileSync(path.join(ROOT, 'routes', 'index.js'), 'utf8');
  assert.match(index, /require\('\.\/activityItems'\)/);
  assert.match(index, /^\s+activityItems,$/m);
  const { PROJECT_ADMIN_SESSION_DENY_PREFIXES } = require('../../lib/projectAdminApiAuth.js');
  assert.ok(PROJECT_ADMIN_SESSION_DENY_PREFIXES.includes('/api/activity-items'));
  assert.ok(PROJECT_ADMIN_SESSION_DENY_PREFIXES.includes('/api/activity-tags'));
});

test('a page past the end is an empty page with the real total, not an error (SC-1134 rework 2)', async () => {
  const w = world();
  await w.store.addItems([item('https://example.com/p1'), item('https://example.com/p2')], A);
  const past = await w.store.listItems(10, A, { offset: 5 });
  assert.equal(past.ok, true, JSON.stringify(past));
  assert.deepEqual(past.data.items, []);
  assert.equal(past.data.total, 2);
  assert.equal(past.data.hasMore, false);
  assert.ok(past.data.notice);
  const empty = await w.store.listItems(10, B, { offset: 10 });
  assert.equal(empty.ok, true);
  assert.equal(empty.data.total, 0);
});

test('the list route passes tz through, so a different zone moves the day boundary', async () => {
  const w = world();
  const route = require('../../routes/activityItems.js');
  await w.store.addItems([item('https://example.com/late', { title: 'late', seenAt: '2027-01-01T06:30:00Z' })], A);
  const get = async (url) => {
    const res = fakeRes();
    await route.handle(fakeReq(url, 'GET', 'proj_a'), res, url.split('?')[0], 'GET');
    return res.body.data.items.map((i) => i.title);
  };
  assert.deepEqual(await get('/api/activity-items?from=2026-12-31&to=2026-12-31'), ['late']);
  assert.deepEqual(await get('/api/activity-items?from=2026-12-31&to=2026-12-31&tz=UTC'), []);
});

// ── SC-1134 rework 3: the 1,000-row read cap, tag-list size, empty tag pages ──

test('a tag on 1,200 items filters to ALL 1,200, though the database returns 1,000 rows a read', async () => {
  const w = world();
  for (let start = 0; start < 1200; start += 200) {
    const batch = [];
    for (let i = start; i < start + 200; i += 1) batch.push(item(`https://example.com/bulk/${i}`, { title: `bulk ${i}` }));
    assert.equal((await w.store.addItems(batch, A)).ok, true);
  }
  const ids = w.items().map((r) => r.id);
  for (let start = 0; start < ids.length; start += 500) {
    const done = await w.store.changeTags({ itemIds: ids.slice(start, start + 500), add: ['bulk'] }, A);
    assert.equal(done.ok, true, JSON.stringify(done));
  }
  assert.equal(w.pairs().length, 1200);
  const first = await w.store.listItems(200, A, { tag: 'bulk' });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.data.total, 1200);
  const last = await w.store.listItems(200, A, { tag: 'bulk', offset: 1000 });
  assert.equal(last.data.items.length, 200);
  assert.equal(last.data.hasMore, false);
  assert.ok(last.data.items.every((i) => i.tags.length === 1 && i.tags[0].tag === 'bulk'));
});

test('a tag on more than 2,000 items is refused, not silently cut short', async () => {
  const w = world();
  await seed(w);
  const tag = (await w.store.createTag({ tag: 'huge' }, A)).data;
  const ghost = '00000000-0000-4000-8000-000000000001';
  for (let i = 0; i < 2001; i += 1) {
    w.pairs().push({ id: `p${i}`, project_id: 'proj_a', owner_user_id: 'dane', item_id: ghost, tag_id: tag.id });
  }
  const res = await w.store.listItems(100, A, { tag: 'huge' });
  assert.equal(res.ok, false);
  assert.match(res.error, /more than 2000 items/);
});

test('more than 1,000 tags are all listed and found', async () => {
  const w = world();
  for (let i = 0; i < 1100; i += 1) {
    w.tags().push({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, project_id: 'proj_a', owner_user_id: 'dane', tag: `t${String(i).padStart(4, '0')}` });
  }
  const all = await w.store.listTags(5000, A);
  assert.equal(all.data.length, 1100);
  const again = await w.store.createTag({ tag: 't1099' }, A);
  assert.equal(again.ok, true);
  assert.equal(again.existed, true);
  assert.equal(w.tags().length, 1100);
});

test('tagging: too many names in one call is refused before anything is created', async () => {
  const w = world();
  await seed(w);
  const many = Array.from({ length: 51 }, (_, i) => `n${i}`);
  const res = await w.store.changeTags({ itemIds: [w.items()[0].id], add: many }, A);
  assert.equal(res.ok, false);
  assert.equal(res.status, 400);
  assert.equal(w.tags().length, 0);
  const rem = await w.store.changeTags({ itemIds: [w.items()[0].id], remove: many }, A);
  assert.equal(rem.ok, false);
});

test('the tag-change route is rate limited', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes', 'activityItems.js'), 'utf8');
  assert.match(src, /checkEndpointLimit\(req, res, 'activityItems\.tag'\)/);
  const limiter = fs.readFileSync(path.join(ROOT, 'lib', 'rateLimiter.js'), 'utf8');
  assert.match(limiter, /'activityItems\.tag'/);
});

test('a tag-filtered page past the end is an empty page with a notice', async () => {
  const w = world();
  await seed(w);
  await w.store.changeTags({ itemIds: w.items().slice(0, 2).map((r) => r.id), add: ['few'] }, A);
  const past = await w.store.listItems(10, A, { tag: 'few', offset: 20 });
  assert.equal(past.ok, true, JSON.stringify(past));
  assert.deepEqual(past.data.items, []);
  assert.equal(past.data.total, 2);
  assert.match(past.data.notice, /no more items/i);
});

// ── SC-1137: flagging a social profile ───────────────────────────────────

async function person(w, scope, name, url, key) {
  const sc = require('../../lib/projectScope.js');
  const row = await sc.scopedInsertRow('social_contacts', { platform: 'LinkedIn', name, profile_url: url, identity_key: key || url }, scope);
  const res = await require('../../lib/supabase.js').sbQuery({
    method: 'POST', table: 'social_contacts', body: [row], headers: { Prefer: 'return=representation' },
  });
  assert.equal(res.ok, true, JSON.stringify(res));
  return res.data[0].id;
}

test('flagging a person: one profile item linked by id, flagging again makes no second one', async () => {
  const w = world();
  const id = await person(w, A, 'Ada Lovelace', 'https://www.linkedin.com/in/ada');
  const flag = () => w.store.addItems([{ kind: 'profile', url: 'https://www.linkedin.com/in/ada', title: 'Ada Lovelace', source: 'LinkedIn', linkedSocialContactId: id }], A);
  const first = await flag();
  assert.equal(first.data.added, 1, JSON.stringify(first));
  const second = await flag();
  assert.equal(second.data.added, 0);
  assert.equal(w.items().length, 1);
  assert.equal(w.items()[0].linked_social_contact_id, id);
  assert.equal(w.items()[0].kind, 'profile');
  assert.deepEqual((await w.store.flaggedContacts(A)).data.socialContactIds, [id]);
  assert.deepEqual((await w.store.flaggedContacts(B)).data.socialContactIds, []);
});

test('renaming the person shows the new name on the activity item (linked by id)', async () => {
  const w = world();
  const id = await person(w, A, 'Ada Lovelace', 'https://www.linkedin.com/in/ada');
  await w.store.addItems([{ kind: 'profile', url: 'https://www.linkedin.com/in/ada', title: 'Ada Lovelace', linkedSocialContactId: id }], A);
  assert.equal((await w.store.listItems(100, A, {})).data.items[0].linkedName, 'Ada Lovelace');
  w.contacts().find((c) => c.id === id).name = 'Ada King';
  const after = (await w.store.listItems(100, A, {})).data.items[0];
  assert.equal(after.linkedName, 'Ada King');
  assert.equal(after.linkedSocialContactId, id);
});

test('REFUSED: a link to another project\'s person, or to something that is not an id', async () => {
  const w = world();
  const theirs = await person(w, B, 'Bee', 'https://www.linkedin.com/in/bee');
  const out = await w.store.addItems([
    { kind: 'profile', url: 'https://www.linkedin.com/in/bee', linkedSocialContactId: theirs },
    { kind: 'profile', url: 'https://www.linkedin.com/in/x', linkedSocialContactId: 'not-an-id' },
  ], A);
  assert.equal(out.data.added, 0);
  assert.equal(out.data.refused.length, 2);
  assert.match(out.data.refused[0].reason, /not a person in this project/);
  assert.equal(w.items().length, 0);
});

test('routes: the flagged-profiles answer is GET only and reaches the route', async () => {
  const w = world();
  const route = require('../../routes/activityItems.js');
  const id = await person(w, A, 'Ada', 'https://www.linkedin.com/in/ada');
  await w.store.addItems([{ kind: 'profile', url: 'https://www.linkedin.com/in/ada', linkedSocialContactId: id }], A);
  const call = async (method) => {
    const res = fakeRes();
    await route.handle(fakeReq('/api/activity-items/flagged-profiles', method, 'proj_a'), res, '/api/activity-items/flagged-profiles', method);
    return res;
  };
  assert.deepEqual((await call('GET')).body.data.socialContactIds, [id]);
  assert.equal((await call('POST')).status, 405);
});

test('a flag on a URL whose row is dated in the future is still linked, and reported as linked', async () => {
  const w = world();
  const id = await person(w, A, 'Ada Lovelace', 'https://www.linkedin.com/in/ada');
  await w.store.addItems([{ kind: 'profile', url: 'https://www.linkedin.com/in/ada', seenAt: '2099-01-01T00:00:00Z' }], A);
  assert.equal(w.items()[0].linked_social_contact_id ?? null, null);
  const out = await w.store.addItems([{ kind: 'profile', url: 'https://www.linkedin.com/in/ada', linkedSocialContactId: id }], A);
  assert.equal(out.data.added, 0);
  assert.equal(out.data.unchanged, 1);
  assert.equal(out.data.linked, 1);
  assert.equal(w.items()[0].linked_social_contact_id, id);
});

test('a caller cannot store a CRM contact id: the field is ignored', async () => {
  const w = world();
  await w.store.addItems([{ kind: 'profile', url: 'https://www.linkedin.com/in/q', linkedCrmContactId: 'anything-or-another-projects-id' }], A);
  assert.equal(w.items()[0].linked_crm_contact_id ?? null, null);
});

test('a flag on a URL already stored as a site makes it a profile', async () => {
  const w = world();
  const id = await person(w, A, 'Ada Lovelace', 'https://www.linkedin.com/in/ada');
  await w.store.addItems([{ kind: 'site', url: 'https://www.linkedin.com/in/ada', title: 'Ada | LinkedIn' }], A);
  assert.equal(w.items()[0].kind, 'site');
  const out = await w.store.addItems([{ kind: 'profile', url: 'https://www.linkedin.com/in/ada', title: 'Ada Lovelace', linkedSocialContactId: id }], A);
  assert.equal(out.data.linked, 1, JSON.stringify(out));
  assert.equal(w.items()[0].kind, 'profile');
  assert.equal((await w.store.listItems(100, A, { kind: 'profile' })).data.items.length, 1);
});

test('a flag never takes a row away from another person who shares the URL', async () => {
  const w = world();
  const ada = await person(w, A, 'Ada', 'https://www.linkedin.com/in/shared');
  const dup = await person(w, A, 'Ada (duplicate)', 'https://www.linkedin.com/in/shared', 'dup-key');
  const item = (who) => ({ kind: 'profile', url: 'https://www.linkedin.com/in/shared', linkedSocialContactId: who });
  await w.store.addItems([item(ada)], A);
  const out = await w.store.addItems([item(dup)], A);
  assert.equal(out.data.linked, 0, JSON.stringify(out));
  assert.equal(out.data.refused.length, 1);
  assert.match(out.data.refused[0].reason, /different person/);
  assert.equal(w.items()[0].linked_social_contact_id, ada);
});
