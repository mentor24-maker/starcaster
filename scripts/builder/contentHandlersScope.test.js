'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-1105: content-transform rules belong to a project. Without the fix, one
 * project's rule ran on every project's imports, anyone could delete a shared
 * rule, a refused delete answered success, and a runaway pattern hung the run.
 */

const supabase = require('../../lib/supabase');

let rows = [];
let failNext = null; // { method, status }
const realQuery = supabase.sbQuery;
const realConfigured = supabase.isConfigured;

// The store takes sbQuery at load time, so the fake goes in BEFORE it loads.
function install() {
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', query = '', body }) => {
    if (failNext && failNext.method === method) {
      const f = failNext; failNext = null;
      return { ok: false, status: f.status, error: 'refused' };
    }
    if (method === 'POST') { rows.push({ ...body }); return { ok: true, status: 201, data: [body] }; }
    const id = /id=eq\.([^&]+)/.exec(query);
    if (method === 'DELETE') { rows = rows.filter((r) => r.id !== decodeURIComponent(id[1])); return { ok: true, status: 204 }; }
    if (method === 'PATCH') { rows.find((r) => r.id === decodeURIComponent(id[1])).enabled = body.enabled; return { ok: true, status: 204 }; }
    if (id) return { ok: true, status: 200, data: rows.filter((r) => r.id === decodeURIComponent(id[1])) };
    return { ok: true, status: 200, data: rows.map((r) => ({ ...r })) };
  };
}
install();
const store = require('../../lib/contentHandlersStore');

test.beforeEach(() => { rows = []; failNext = null; });
test.after(() => { supabase.sbQuery = realQuery; supabase.isConfigured = realConfigured; });

const A = { projectId: 'proj-a', userId: 'u1' };
const B = { projectId: 'proj-b', userId: 'u2' };
const rule = { name: 'r', type: 'find-replace', pattern: 'foo', replacement: 'bar' };

test('project A rule is not seen by project B, shared rules are seen by both', async () => {
  const made = await store.createHandler(rule, { scope: A });
  assert.equal(made.ok, true, JSON.stringify(made));
  const shared = await store.createHandler({ ...rule, name: 's', shared: true }, { scope: A, platformAdmin: true });
  assert.equal(shared.ok, true);
  assert.deepEqual((await store.listHandlers(A)).map((h) => h.name).sort(), ['r', 's']);
  assert.deepEqual((await store.listHandlers(B)).map((h) => h.name), ['s']);
});

test('a plain member cannot make a shared rule; a rule needs a project', async () => {
  const a = await store.createHandler({ ...rule, shared: true }, { scope: A, platformAdmin: false });
  assert.equal(a.status, 403);
  const b = await store.createHandler(rule, { scope: {} });
  assert.equal(b.status, 400);
});

test('only a platform admin changes a shared rule; project rules stay in their project', async () => {
  const shared = (await store.createHandler({ ...rule, shared: true }, { scope: A, platformAdmin: true })).handler;
  const own = (await store.createHandler(rule, { scope: A })).handler;
  assert.equal((await store.deleteHandler(shared.id, { scope: A, platformAdmin: false })).status, 403);
  assert.equal((await store.toggleHandler(own.id, false, { scope: B, platformAdmin: false })).status, 404);
  assert.equal((await store.deleteHandler(own.id, { scope: B, platformAdmin: true })).status, 404);
  assert.equal((await store.toggleHandler(own.id, false, { scope: A })).ok, true);
  assert.equal(rows.find((r) => r.id === own.id).enabled, false);
  assert.equal((await store.deleteHandler(shared.id, { scope: A, platformAdmin: true })).ok, true);
});

test('a delete the database refuses is reported, not answered as success', async () => {
  const own = (await store.createHandler(rule, { scope: A })).handler;
  failNext = { method: 'DELETE', status: 500 };
  const r = await store.deleteHandler(own.id, { scope: A });
  assert.equal(r.ok, false);
  assert.equal(rows.length, 1);
});

test('a rule row with no owner (pre-migration) is shown to nobody', () => {
  assert.equal(store.visibleTo({ id: 'x', pattern: 'a' }, 'proj-a'), false);
  assert.equal(store.visibleTo({ shared: true }, 'proj-a'), true);
});

test('long, slow and malformed patterns are refused when saved', () => {
  assert.match(store.validateHandlerInput({ type: 'delete', pattern: 'a'.repeat(301) }), /too long/);
  assert.match(store.validateHandlerInput({ type: 'delete', pattern: '(a+)+$' }), /too slow/);
  assert.match(store.validateHandlerInput({ type: 'delete', pattern: '(' }), /not a valid/);
  assert.match(store.validateHandlerInput({ type: 'delete', pattern: 'a', flags: 'y' }), /flags/);
  assert.equal(store.validateHandlerInput({ type: 'delete', pattern: '<span[^>]*>' }), '');
});

test('a stored runaway pattern is skipped on a real page instead of hanging', () => {
  const html = `<p>${'a'.repeat(60)}!</p>`;
  const started = Date.now();
  const out = store.applyHandlers(html, [
    { enabled: true, type: 'delete', pattern: '(a+)+$', flags: 'gi' },
    { enabled: true, type: 'find-replace', pattern: 'p>', replacement: 'div>', flags: 'g' },
  ]);
  assert.ok(Date.now() - started < 3000);
  assert.ok(out.includes('<div>'), 'later rules still run');
});

test('one slow rule over 20 blocks costs about one timeout, not 20', () => {
  const handlers = [{ enabled: true, type: 'delete', pattern: '(\\w+\\s?)+$', flags: 'gi' }];
  const block = `<p>${'word '.repeat(40)}!</p>`;
  const started = Date.now();
  for (let i = 0; i < 20; i++) store.applyHandlers(block, handlers);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test('runaway shapes built from the pattern\'s own letters are refused when saved', () => {
  assert.match(store.validateHandlerInput({ type: 'delete', pattern: '(b+)+c' }), /too slow/);
  assert.match(store.validateHandlerInput({ type: 'delete', pattern: '(x+x+)+y' }), /too slow/);
});

test('the stored pattern is the trimmed one that was validated', async () => {
  const made = await store.createHandler({ ...rule, pattern: '  foo  ' }, { scope: A });
  assert.equal(made.handler.pattern, 'foo');
});

test('only a missing-column error reads as "run the SQL"', async () => {
  const origin = supabase.sbQuery;
  supabase.sbQuery = async ({ method, ...rest }) => method === 'POST'
    ? { ok: false, status: 400, error: 'null value in column "name" violates not-null constraint' }
    : origin({ method, ...rest });
  const r = await store.createHandler(rule, { scope: A });
  supabase.sbQuery = origin;
  assert.notEqual(r.code, 'MIGRATION_PENDING');
});

test('several fast rules over 2,000 blocks: every block gets every rule', () => {
  const handlers = ['cat1', 'cat2', 'cat3', 'cat4'].map((p, i) => ({
    enabled: true, type: 'find-replace', pattern: p, replacement: `dog${i + 1}`, flags: 'g',
  }));
  for (let i = 0; i < 2000; i++) {
    const out = store.applyHandlers('<p>cat1 cat2 cat3 cat4</p>', handlers);
    assert.equal(out, '<p>dog1 dog2 dog3 dog4</p>', `block ${i}`);
  }
});

test('a digit-run runaway pattern is refused when saved', () => {
  assert.match(store.validateHandlerInput({ type: 'delete', pattern: '^(\\d+)+$' }), /too slow/);
});
