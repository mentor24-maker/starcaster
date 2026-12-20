'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-1107 — a share between two projects is allowed only while one account
 * belongs to both. Removing a member must end any share that lost that link,
 * and the answer must name it. Fake Supabase: the tables are plain arrays and
 * the fake honours eq., in.() and neq. filters.
 */

const supabasePath = require.resolve('../../lib/supabase');
const mods = [
  supabasePath,
  require.resolve('../../lib/builderProjectSharesStore'),
  require.resolve('../../lib/projectsStore'),
];

function parse(query) {
  const f = [];
  for (const part of String(query || '').split('&')) {
    let m = part.match(/^([a-z_]+)=eq\.(.*)$/);
    if (m) { f.push((r) => String(r[m[1]] ?? '') === decodeURIComponent(m[2])); continue; }
    m = part.match(/^([a-z_]+)=in\.\((.*)\)$/);
    if (m) { const set = m[2].split(',').map(decodeURIComponent); f.push((r) => set.includes(String(r[m[1]] ?? ''))); }
  }
  return (row) => f.every((fn) => fn(row));
}

function load({ memberships, shares, failShareDelete = false }) {
  for (const p of mods) delete require.cache[p];
  const supabase = require(supabasePath);
  const db = {
    app_project_memberships: memberships.map((r) => ({ ...r })),
    app_projects: [{ id: 'A', name: 'Alpha' }, { id: 'B', name: 'Bravo' }, { id: 'C', name: 'Charlie' }],
    builder_project_shares: shares.map((r) => ({ ...r })),
  };
  supabase.isConfigured = () => true;
  supabase.tableConfig = () => ({ builderProjectShares: 'builder_project_shares' });
  supabase.sbQuery = async ({ method = 'GET', table, query = '', body }) => {
    const rows = db[table];
    if (!rows) return { ok: false, status: 404, error: `no table ${table}` };
    const match = parse(query);
    if (method === 'GET') return { ok: true, status: 200, data: rows.filter(match).map((r) => ({ ...r })) };
    if (method === 'PATCH') { rows.filter(match).forEach((r) => Object.assign(r, body)); return { ok: true, status: 204, data: [] }; }
    if (method === 'DELETE') {
      if (failShareDelete && table === 'builder_project_shares') return { ok: false, status: 500, error: 'boom' };
      db[table] = rows.filter((r) => !match(r));
      return { ok: true, status: 204, data: [] };
    }
    return { ok: false, status: 405, error: 'unexpected' };
  };
  const store = require('../../lib/projectsStore');
  return { db, store };
}

const m = (project_id, user_id, role, status = 'active') => ({ project_id, user_id, role, status });
const share = (project_id, target_project_id) => ({ project_id, target_project_id, owner_user_id: 'u', object_type: 'saved_sections', object_id: '' });

// Owner "boss" runs A. "u" is an owner of A and a member of B.
const BASE = [m('A', 'boss', 'owner'), m('A', 'u', 'owner'), m('B', 'boss', 'owner'), m('B', 'u', 'member')];

async function remove(h, projectId, target, requester) {
  process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://fake';
  return h.store.removeMemberFromProject(projectId, target, requester);
}

test('removing the only linking member from the target ends the share and names it', async () => {
  const h = load({ memberships: [m('A', 'u', 'owner'), m('B', 'boss', 'owner'), m('B', 'u', 'member')], shares: [share('A', 'B')] });
  const res = await remove(h, 'B', 'u', 'boss');
  assert.equal(res.ok, true);
  assert.deepEqual(res.data.endedShares, [{ from: 'A', to: 'B', names: { from: 'Alpha', to: 'Bravo' } }]);
  assert.equal(h.db.builder_project_shares.length, 0);
});

test('another owner of the source still in the target keeps the share', async () => {
  const h = load({ memberships: [...BASE], shares: [share('A', 'B')] });
  const res = await remove(h, 'B', 'u', 'boss');
  assert.equal(res.ok, true);
  assert.deepEqual(res.data.endedShares, []);
  assert.equal(h.db.builder_project_shares.length, 1);
});

test('removing an owner from the source ends the share when no other owner of it is in the target', async () => {
  const h = load({ memberships: [m('A', 'boss', 'owner'), m('A', 'u', 'owner'), m('B', 'u', 'member'), m('B', 'other', 'owner')], shares: [share('A', 'B')] });
  const res = await remove(h, 'A', 'u', 'boss');
  assert.equal(res.ok, true);
  assert.equal(res.data.endedShares.length, 1);
  assert.equal(h.db.builder_project_shares.length, 0);
});

test('a share that does not involve the project is left alone', async () => {
  const h = load({ memberships: [...BASE, m('C', 'x', 'owner')], shares: [share('A', 'B'), share('C', 'A')] });
  const res = await remove(h, 'B', 'u', 'boss');
  assert.deepEqual(res.data.endedShares, []);
  assert.equal(h.db.builder_project_shares.length, 2, 'C→A has no owner of C in A, but removal from B did not touch it');
});

test('a failure to end a share is reported in the answer, never swallowed', async () => {
  const h = load({ memberships: [m('A', 'u', 'owner'), m('B', 'boss', 'owner'), m('B', 'u', 'member')], shares: [share('A', 'B')], failShareDelete: true });
  const res = await remove(h, 'B', 'u', 'boss');
  assert.equal(res.data.removed, true);
  assert.match(res.data.shareError, /Could not end the share Alpha → Bravo/);
  assert.equal(h.db.builder_project_shares.length, 1);
});
