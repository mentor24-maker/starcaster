'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { EXTRA_PURGE_TABLES, KEPT_TABLES, RENAMED_TABLES, CLEARED_SEPARATELY } = require('../../lib/projectOwnedTables.js');

const ROOT = path.join(__dirname, '..', '..');

/** Every table a docs/SQL file or the production snapshot creates with a project_id column. */
function tablesWithProjectId() {
  const found = new Set();
  const dir = path.join(ROOT, 'docs', 'SQL');
  const sources = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => path.join(dir, f));
  sources.push(path.join(ROOT, 'docs', 'schema', 'production.sql'));
  const re = /create table (?:if not exists )?(?:"?public"?\.)?"?([a-z0-9_]+)"?\s*\(([\s\S]*?)\n\)\s*;/gi;
  for (const file of sources) {
    const text = fs.readFileSync(file, 'utf8');
    let m;
    while ((m = re.exec(text))) {
      if (/^\s*"?project_id"?\s/m.test(m[2])) found.add(m[1]);
    }
  }
  return found;
}

/** Tables the database clears itself: a foreign key to the project row with ON DELETE CASCADE. */
function cascadedTables() {
  const text = fs.readFileSync(path.join(ROOT, 'docs', 'schema', 'production.sql'), 'utf8');
  const out = new Set();
  const re = /ALTER TABLE ONLY "public"\."([a-z0-9_]+)"\s+ADD CONSTRAINT[^;]*REFERENCES "public"\."app_projects"\("id"\) ON DELETE CASCADE/g;
  let m;
  while ((m = re.exec(text))) out.add(m[1]);
  return out;
}

test('every table carrying a project_id is either cleared on delete, kept with a reason, or cascaded', () => {
  const { purgeTableNames } = require('../../lib/projectDeleteStore.js');
  const handled = new Set([
    ...purgeTableNames(),
    ...Object.keys(KEPT_TABLES),
    ...Object.keys(RENAMED_TABLES),
    ...Object.keys(CLEARED_SEPARATELY),
    ...cascadedTables(),
  ]);
  const missing = [...tablesWithProjectId()].filter((t) => !handled.has(t)).sort();
  assert.deepEqual(
    missing,
    [],
    `These tables hold a project's rows but project deletion neither clears nor deliberately keeps them. `
      + `Add each to EXTRA_PURGE_TABLES or KEPT_TABLES (with a reason) in lib/projectOwnedTables.js: ${missing.join(', ')}`,
  );
});

test('every kept table has a written reason, and nothing is both cleared and kept', () => {
  for (const [table, reason] of Object.entries(KEPT_TABLES)) {
    assert.ok(String(reason).trim().length > 10, `${table} is kept without a reason`);
    assert.ok(!EXTRA_PURGE_TABLES.includes(table), `${table} is both cleared and kept`);
  }
});

function loadWithFakeDatabase({ routes = [], projects = [], heldRows = null } = {}) {
  const supabasePath = require.resolve('../../lib/supabase.js');
  const storePath = require.resolve('../../lib/projectDeleteStore.js');
  const inboundPath = require.resolve('../../lib/inboundEmailStore.js');
  const projectsStorePath = require.resolve('../../lib/projectsStore.js');
  const peoplePath = require.resolve('../../lib/peopleStore.js');
  const paths = [supabasePath, storePath, inboundPath, projectsStorePath, peoplePath];
  const saved = new Map(paths.map((p) => [p, require.cache[p]]));
  const deletes = [];
  const stub = (p, exports) => { require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

  stub(supabasePath, {
    isConfigured: () => true,
    tableConfig: () => ({ contacts: 'contacts', assets: 'assets' }),
    sbQuery: async ({ method, table, query }) => {
      if (method === 'DELETE') {
        deletes.push({ table, query });
        // Only blog_posts holds a row; every other table is empty.
        return { ok: true, status: 200, data: table === 'blog_posts' ? [{ id: 1 }, { id: 2 }] : [] };
      }
      if (method === 'POST' && table === 'inbound_email_routes') {
        const gone = heldRows && deletes.some((d) => d.table === 'inbound_email_routes');
        if (heldRows && !gone) return { ok: false, status: 409, error: 'duplicate key' };
        return { ok: true, status: 201, data: [{ project_id: 'proj_x', owner_user_id: 'user_1' }] };
      }
      if (heldRows && table === 'inbound_email_routes' && /address=eq/.test(query)) {
        return { ok: true, status: 200, data: heldRows };
      }
      if (table === 'app_projects') {
        const ids = String(decodeURIComponent(query)).match(/"([^"]+)"/g) || [];
        const wanted = ids.map((s) => s.replace(/"/g, ''));
        return { ok: true, status: 200, data: projects.filter((id) => wanted.includes(id)).map((id) => ({ id })) };
      }
      if (table === 'inbound_email_routes') return { ok: true, status: 200, data: routes };
      return { ok: true, status: 200, data: [] };
    },
  });
  stub(projectsStorePath, {
    listProjectsForUser: async () => ({ ok: true, data: [{ id: 'proj_x', membership: { role: 'owner' } }] }),
  });
  stub(peoplePath, { supportsPeopleTable: async () => false, deletePersonIfOrphaned: async () => false });
  delete require.cache[storePath];
  delete require.cache[inboundPath];
  const restore = () => {
    for (const [p, prev] of saved) { if (prev) require.cache[p] = prev; else delete require.cache[p]; }
  };
  return { store: require(storePath), inbound: require(inboundPath), deletes, restore };
}

test('deleting a project with its data removes its blog posts, contacts and email routes', async () => {
  const env = loadWithFakeDatabase();
  try {
    const res = await env.store.deleteProjectForUser('proj_x', 'user_1', { purgeAssociated: true });
    assert.equal(res.ok, true);
    for (const table of ['blog_posts', 'crm_contacts', 'inbound_email_routes', 'crm_form_submissions', 'bookings', 'site_redirects']) {
      assert.ok(
        env.deletes.some((d) => d.table === table && d.query === 'project_id=eq.proj_x'),
        `${table} was not cleared for the deleted project`,
      );
    }
    assert.deepEqual(
      res.data.purge.tablesCleared,
      [{ table: 'blog_posts', rows: 2 }],
      'the answer lists only tables that actually held rows, with the count',
    );
    assert.ok(res.data.purge.tablesKept.length > 0, 'the answer must say what was kept');
  } finally {
    env.restore();
  }
});

test('the inbound email webhook does not find a route whose project has been deleted', async () => {
  const routes = [
    { address: 'a@x.com', forward_to: 'me@y.com', enabled: true, project_id: 'proj_gone' },
    { address: 'b@x.com', forward_to: 'me@y.com', enabled: true, project_id: 'proj_live' },
  ];
  const env = loadWithFakeDatabase({ routes, projects: ['proj_live'] });
  try {
    const res = await env.inbound.findRoutes(['a@x.com', 'b@x.com']);
    assert.equal(res.ok, true);
    assert.deepEqual(res.data.map((r) => r.address), ['b@x.com']);
  } finally {
    env.restore();
  }
});

test('email routes are removed on EVERY delete, even with the data box unticked', async () => {
  const env = loadWithFakeDatabase();
  try {
    const res = await env.store.deleteProjectForUser('proj_x', 'user_1', { purgeAssociated: false });
    assert.equal(res.ok, true);
    for (const table of ['inbound_email_deliveries', 'inbound_email_routes']) {
      assert.ok(
        env.deletes.some((d) => d.table === table && d.query === 'project_id=eq.proj_x'),
        `${table} was not cleared when the box was unticked`,
      );
    }
    assert.ok(!env.deletes.some((d) => d.table === 'blog_posts'), 'unticked must still keep the other data');
  } finally {
    env.restore();
  }
});

test('adding an address held only by a deleted project clears the leftover and succeeds', async () => {
  const env = loadWithFakeDatabase({ projects: ['proj_x'], heldRows: [{ id: 7, project_id: 'proj_gone' }] });
  try {
    const res = await env.inbound.addRoute(
      { address: 'a@x.com', forwardTo: 'me@y.com' },
      { projectId: 'proj_x', userId: 'user_1' },
    );
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.ok(env.deletes.some((d) => d.table === 'inbound_email_routes' && d.query === 'id=eq.7'));
  } finally {
    env.restore();
  }
});

test('adding an address held by a LIVE project is still refused and nothing is deleted', async () => {
  const env = loadWithFakeDatabase({ projects: ['proj_other'], heldRows: [{ id: 8, project_id: 'proj_other' }] });
  try {
    const res = await env.inbound.addRoute(
      { address: 'a@x.com', forwardTo: 'me@y.com' },
      { projectId: 'proj_x', userId: 'user_1' },
    );
    assert.equal(res.ok, false);
    assert.equal(res.status, 409);
    assert.equal(env.deletes.length, 0);
  } finally {
    env.restore();
  }
});
