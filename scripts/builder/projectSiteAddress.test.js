'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-1097: every new project gets its own <name>.starcaster.pro address, and
 * nobody can take a name that already means something (app = the admin app).
 * The store runs against a small fake database, so this exercises the real
 * create and update paths, not just the naming helper.
 */

const supabasePath = require.resolve('../../lib/supabase.js');
const storePath = require.resolve('../../lib/projectsStore.js');
const helperPath = require.resolve('../../lib/projectSiteAddress.js');

function loadStore(reserved, opts = {}) {
  let dupLeft = opts.duplicateInserts || 0;
  let heldFails = !!opts.heldLookupFails;
  const rows = { projects: [], memberships: [] };
  const fake = {
    isConfigured: () => true,
    sbQuery: async ({ method = 'GET', table, query = '', body }) => {
      const key = table === 'app_project_memberships' ? 'memberships' : 'projects';
      if (method === 'POST' && key === 'projects' && dupLeft > 0 && body[0].domain) {
        dupLeft -= 1;
        return { ok: false, status: 409, error: 'duplicate key value violates unique constraint "app_projects_domain_idx"' };
      }
      if (method === 'POST') { rows[key].push(...body); return { ok: true, status: 201, data: body }; }
      if (method === 'PATCH') {
        const id = /id=eq\.([^&]+)/.exec(query)?.[1];
        const row = rows.projects.find((r) => r.id === decodeURIComponent(id));
        Object.assign(row, body);
        return { ok: true, status: 200, data: [row] };
      }
      const q = decodeURIComponent(query);
      if (key === 'memberships') {
        const uid = /user_id=eq\.([^&]+)/.exec(q)?.[1];
        return { ok: true, status: 200, data: rows.memberships.filter((m) => !uid || m.user_id === uid) };
      }
      if (heldFails && q.includes('domain=ilike')) return { ok: false, status: 503, error: 'upstream timeout' };
      const like = /domain=ilike\.([^&]+)/.exec(q)?.[1];
      if (like) {
        const re = new RegExp(`^${like.replace(/\./g, '\\.').replace(/\*/g, '.*')}$`);
        return { ok: true, status: 200, data: rows.projects.filter((r) => re.test(r.domain || '')).map((r) => ({ domain: r.domain })) };
      }
      const slug = /slug=eq\.([^&]+)/.exec(q)?.[1];
      if (slug) return { ok: true, status: 200, data: rows.projects.filter((r) => r.slug === slug) };
      const dom = /domain=eq\.([^&]+)/.exec(q)?.[1];
      if (dom) return { ok: true, status: 200, data: rows.projects.filter((r) => r.domain === dom && !q.includes(`id=neq.${r.id}`)) };
      const ids = /id=in\.\(([^)]*)\)/.exec(q)?.[1];
      return { ok: true, status: 200, data: ids ? rows.projects.filter((r) => ids.split(',').includes(r.id)) : rows.projects };
    },
  };
  delete require.cache[storePath];
  delete require.cache[helperPath];
  require.cache[supabasePath] = { id: supabasePath, filename: supabasePath, loaded: true, exports: fake };
  if (reserved) {
    const helper = require(helperPath);
    for (const k of Object.keys(helper.RESERVED_NAMES)) delete helper.RESERVED_NAMES[k];
  }
  return { store: require(storePath), rows };
}

test('1: "Press Play Two" gets pressplaytwo.starcaster.pro', async () => {
  const { store } = loadStore();
  const res = await store.createProjectForUser({ name: 'Press Play Two' }, 'u1');
  assert.equal(res.ok, true);
  assert.equal(res.data.domain, 'pressplaytwo.starcaster.pro');
});

test('2: a second project with the same name gets -2', async () => {
  const { store } = loadStore();
  await store.createProjectForUser({ name: 'Press Play Two' }, 'u1');
  const res = await store.createProjectForUser({ name: 'Press Play Two', slug: 'other' }, 'u1');
  assert.equal(res.data.domain, 'pressplaytwo-2.starcaster.pro');
});

test('3: App, WWW and Send never get the reserved name', async () => {
  const { store } = loadStore();
  for (const n of ['App', 'WWW', 'Send']) {
    const res = await store.createProjectForUser({ name: n }, 'u1');
    assert.equal(res.data.domain, `${n.toLowerCase()}-2.starcaster.pro`);
  }
});

test('4: typing app.starcaster.pro into Custom Domain is refused, field unchanged', async () => {
  const { store, rows } = loadStore();
  const created = await store.createProjectForUser({ name: 'Client One' }, 'u1');
  const res = await store.updateProjectForUser(created.data.id, { domain: 'app.starcaster.pro' }, 'u1');
  assert.equal(res.ok, false);
  assert.match(res.error, /app\.starcaster\.pro is the StarCaster admin app's address and cannot be a project's site/);
  assert.equal(rows.projects[0].domain, 'clientone.starcaster.pro');
  // A save that leaves the domain alone still works.
  const same = await store.updateProjectForUser(created.data.id, { domain: 'clientone.starcaster.pro' }, 'u1');
  assert.equal(same.ok, true);
});

test('5: a name of only punctuation still gets project-<id>', async () => {
  const { store } = loadStore();
  const res = await store.createProjectForUser({ name: '!!! ???' }, 'u1');
  assert.match(res.data.domain, /^project-[a-z0-9]+\.starcaster\.pro$/);
});

test('7: the bare platform domain may be set on a project (the company site is one)', async () => {
  const { store, rows } = loadStore();
  const created = await store.createProjectForUser({ name: 'Starcaster' }, 'u1');
  const res = await store.updateProjectForUser(created.data.id, { domain: 'starcaster.pro' }, 'u1');
  assert.equal(res.ok, true);
  assert.equal(rows.projects[0].domain, 'starcaster.pro');
});

test('8: a duplicate-key rejection on the first insert picks the next name and still creates the project', async () => {
  const { store, rows } = loadStore(false, { duplicateInserts: 1 });
  const res = await store.createProjectForUser({ name: 'Race Case' }, 'u1');
  assert.equal(res.ok, true);
  assert.equal(res.data.domain, 'racecase-2.starcaster.pro');
  assert.equal(rows.projects.length, 1);
});

test('9: if every address is rejected, the project is created with no address', async () => {
  const { store, rows } = loadStore(false, { duplicateInserts: 99 });
  const res = await store.createProjectForUser({ name: 'Always Taken' }, 'u1');
  assert.equal(res.ok, true);
  assert.equal(rows.projects.length, 1);
  assert.ok(!rows.projects[0].domain);
});

test('10: a failed held-address lookup still creates the project (and does not throw)', async () => {
  const { store, rows } = loadStore(false, { heldLookupFails: true });
  const origErr = console.error; let logged = '';
  console.error = (...a) => { logged += a.join(' '); };
  try {
    const res = await store.createProjectForUser({ name: 'Lookup Down' }, 'u1');
    assert.equal(res.ok, true);
  } finally { console.error = origErr; }
  assert.match(logged, /could not look up held site addresses/);
  assert.equal(rows.projects.length, 1);
});

test('6: the reserved list is what stops these (empty it and 3 fails)', async () => {
  const { store } = loadStore(true);
  const res = await store.createProjectForUser({ name: 'App' }, 'u1');
  assert.equal(res.data.domain, 'app.starcaster.pro', 'with no reserved list, App takes the admin address');
  loadStore(); // restore a clean module for any later test
});
