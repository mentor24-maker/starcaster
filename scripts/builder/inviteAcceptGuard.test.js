'use strict';

/**
 * Accepting a project invitation needs a pending link sent to the signed-in
 * email; a used, cancelled or someone-else's link grants nothing (SC-1059).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const supabasePath = require.resolve('../../lib/supabase.js');
const storePath = require.resolve('../../lib/contactProjectInvitationsStore.js');

const TOKEN = 'tok_abc';
const hash = crypto.createHash('sha256').update(TOKEN, 'utf8').digest('hex');
let row;
let patches;
let raceLost;

function load() {
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: {
      sbQuery: async (opts) => {
        if (opts.method === 'PATCH') {
          patches.push(opts);
          const guarded = String(opts.query).includes('status=eq.pending');
          if (guarded && (raceLost || row.status !== 'pending')) return { ok: true, status: 200, data: [] };
          Object.assign(row, opts.body);
          return { ok: true, status: 200, data: [{ id: row.id }] };
        }
        return { ok: true, status: 200, data: [row] };
      },
    },
  };
  delete require.cache[storePath];
  return require(storePath);
}

function freshRow(over = {}) {
  return {
    id: 'cpi_1', contact_id: 'c1', project_id: 'proj_1', email: 'invited@example.com',
    status: 'pending', token_hash: hash, expires_at: new Date(Date.now() + 86400000).toISOString(), ...over,
  };
}

test.beforeEach(() => { patches = []; raceLost = false; row = freshRow(); });

test('a pending link for the signed-in email is accepted once', async () => {
  const store = load();
  const res = await store.acceptContactProjectInvitation(TOKEN, 'Invited@Example.com');
  assert.equal(res.ok, true);
  assert.equal(res.data.projectId, 'proj_1');
  assert.equal(row.status, 'accepted');
});

test('a link already used grants nothing', async () => {
  row = freshRow({ status: 'accepted' });
  const store = load();
  const res = await store.acceptContactProjectInvitation(TOKEN, 'invited@example.com');
  assert.equal(res.ok, false);
  assert.equal(res.status, 409);
  assert.equal(res.data, undefined);
});

test('a revoked link grants nothing', async () => {
  row = freshRow({ status: 'revoked' });
  const store = load();
  const res = await store.acceptContactProjectInvitation(TOKEN, 'invited@example.com');
  assert.equal(res.ok, false);
  assert.equal(res.status, 409);
});

test('a link for a different email grants nothing and is left pending', async () => {
  const store = load();
  const res = await store.acceptContactProjectInvitation(TOKEN, 'someone-else@example.com');
  assert.equal(res.ok, false);
  assert.equal(res.status, 403);
  assert.equal(row.status, 'pending');
  assert.equal(patches.length, 0);
});

test('an expired link is refused', async () => {
  row = freshRow({ expires_at: new Date(Date.now() - 1000).toISOString() });
  const store = load();
  const res = await store.acceptContactProjectInvitation(TOKEN, 'invited@example.com');
  assert.equal(res.ok, false);
  assert.equal(res.status, 410);
});

test('losing the race to another accept is refused', async () => {
  const store = load();
  raceLost = true; // the look-up sees pending, but another accept takes it first
  const res = await store.acceptContactProjectInvitation(TOKEN, 'invited@example.com');
  assert.equal(res.ok, false);
  assert.equal(res.status, 409);
});
