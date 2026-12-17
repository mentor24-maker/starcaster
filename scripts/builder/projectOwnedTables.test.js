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

function loadWithFakeDatabase({ routes = [], projects = [] } = {}) {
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
        return { ok: true, status: 204, data: [] };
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
    assert.ok(res.data.purge.tablesCleared.includes('blog_posts'));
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
