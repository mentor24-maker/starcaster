'use strict';

/**
 * SC-957 — a project's old-address redirects live in the database:
 * lib/siteRedirectsStore.js (rules + serving side) and
 * routes/projectRedirects.js (the editor's API).
 *
 * The fake database reads its schema from docs/SQL/site_redirects_setup.sql,
 * so deleting a tenant column from the SQL fails these tests (landmine 12).
 * Page and post slugs are supplied by wrapping the store, which keeps the
 * fake to the one table under test.
 */

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..', '..');
const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
const supabasePath = require.resolve('../../lib/supabase.js');
const storePath = require.resolve('../../lib/siteRedirectsStore.js');
const routePath = require.resolve('../../routes/projectRedirects.js');

const PROJECTS = {
  delray: { id: 'delray', name: 'Delray', domain: 'delraytennis.com' },
  other: { id: 'other', name: 'Other', domain: 'other.example' },
};
function memberships(userId) {
  if (userId === 'rich') return [{ ...PROJECTS.delray, membership: { role: 'owner' } }];
  if (userId === 'ann') return [{ ...PROJECTS.other, membership: { role: 'owner' } }];
  if (userId === 'viewer') return [{ ...PROJECTS.delray, membership: { role: 'member' } }];
  return [];
}

function world({ rows = [], pages = ['home', 'blog', 'course-fees', 'about'], posts = ['davis-cup'] } = {}) {
  const sql = fs.readFileSync(path.join(ROOT, 'docs', 'SQL', 'site_redirects_setup.sql'), 'utf8');
  const db = createFakeDb(parseSchemaText(sql));
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: { isConfigured: () => true, tableConfig: () => ({}), sbQuery: db.sbQuery },
  };
  delete require.cache[storePath];
  delete require.cache[routePath];
  const real = require('../../lib/siteRedirectsStore.js');
  const store = {
    ...real,
    listPageSlugs: async () => ({ ok: true, status: 200, data: new Set(pages) }),
    listPostSlugs: async () => ({ ok: true, status: 200, data: new Set(posts) }),
  };
  const { createHandler } = require('../../routes/projectRedirects.js');
  let n = 0;
  for (const r of rows) {
    n += 1;
    db.data.get('site_redirects').push({
      id: `a115c635-8658-4dad-a8b1-${String(n).padStart(12, '0')}`,
      project_id: 'delray', owner_user_id: 'rich',
      created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...r,
    });
  }
  const handle = createHandler({ store, listProjectsForUser: async (u) => ({ ok: true, data: memberships(u) }) });
  return { db, store: real, handle, rows: () => db.data.get('site_redirects') };
}

async function call(w, { method = 'GET', path: p, userId = 'rich', body }) {
  const req = { authUser: { id: userId }, body };
  const res = {
    statusCode: 0, headers: {}, payload: null,
    setHeader(k, v) { this.headers[k] = v; },
    end(text) { this.payload = text ? JSON.parse(text) : null; },
  };
  const handled = await w.handle(req, res, p, method);
  return { handled, status: res.statusCode, body: res.payload };
}

const BASE = '/api/projects/delray/redirects';

test('adding a redirect saves it with BOTH tenant columns, read back from the table', async () => {
  const w = world();
  const out = await call(w, { method: 'POST', path: BASE, body: { from: '/Course/Fees/', to: '/course-fees' } });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(w.rows().length, 1);
  const row = w.rows()[0];
  assert.equal(row.from_path, '/course/fees');
  assert.equal(row.to_path, '/course-fees');
  assert.equal(row.project_id, 'delray');
  assert.equal(row.owner_user_id, 'rich');
  assert.deepEqual(out.body.data.redirects.map((r) => [r.from, r.to]), [['/course/fees', '/course-fees']]);
});

test('edit and delete change the stored row, and the next read shows it', async () => {
  const w = world();
  await call(w, { method: 'POST', path: BASE, body: { from: '/old', to: '/blog' } });
  const id = w.rows()[0].id;
  const edited = await call(w, { method: 'PATCH', path: `${BASE}/${id}`, body: { to: '/about' } });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(w.rows()[0].to_path, '/about');
  const gone = await call(w, { method: 'DELETE', path: `${BASE}/${id}` });
  assert.equal(gone.status, 200);
  assert.equal(w.rows().length, 0);
});

test('REFUSED: an old address that differs from its destination only by capitals or a trailing slash', async () => {
  const w = world();
  const out = await call(w, { method: 'POST', path: BASE, body: { from: '/Events-Calendar', to: '/events-calendar/' } });
  assert.equal(out.status, 400);
  assert.match(out.body.error.message, /"\/Events-Calendar" and "\/events-calendar\/" are the same address/);
  assert.match(out.body.error.message, /itself forever/);
  assert.equal(w.rows().length, 0);
});

test('REFUSED: an old address that is a live page would hide that page', async () => {
  const w = world();
  const out = await call(w, { method: 'POST', path: BASE, body: { from: '/blog', to: '/about' } });
  assert.equal(out.status, 400);
  assert.match(out.body.error.message, /"\/blog" is a page that exists/);
  assert.match(out.body.error.message, /hide that page/);
});

test('REFUSED: empty, malformed, off-site, home and duplicate addresses each say why', async () => {
  const w = world({ rows: [{ from_path: '/taken', to_path: '/blog' }] });
  const cases = [
    [{ from: '', to: '/blog' }, 400, /old address is empty/],
    [{ from: 'old', to: '/blog' }, 400, /must start with \//],
    [{ from: '/a b', to: '/blog' }, 400, /space/],
    [{ from: '/a?x=1', to: '/blog' }, 400, /\? or # part/],
    [{ from: '/', to: '/blog' }, 400, /home page/],
    [{ from: '/old', to: '' }, 400, /new page for \/old is empty/],
    [{ from: '/old', to: 'https://evil.example/x' }, 400, /not a page on this site/],
    [{ from: '/old', to: '//evil.example' }, 400, /not a page on this site/],
    [{ from: '/Taken/', to: '/about' }, 409, /already redirects to \/blog/],
  ];
  for (const [body, status, re] of cases) {
    const out = await call(w, { method: 'POST', path: BASE, body });
    assert.equal(out.status, status, JSON.stringify(body) + JSON.stringify(out.body));
    assert.match(out.body.error.message, re);
  }
  assert.equal(w.rows().length, 1);
});

test('WARNED, not refused: /<slug> where only a blog post has that slug', async () => {
  const w = world();
  const out = await call(w, { method: 'POST', path: BASE, body: { from: '/old-cup', to: '/davis-cup' } });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(w.rows().length, 1);
  assert.equal(out.body.data.warnings.length, 1);
  assert.match(out.body.data.warnings[0], /\/blog-post\?post=davis-cup/);
  const fine = await call(w, { method: 'POST', path: BASE, body: { from: '/old-cup2', to: '/blog-post?post=davis-cup' } });
  assert.deepEqual(fine.body.data.warnings, []);
});

test('another project cannot list, change or delete this project\'s redirects, and a viewer cannot write', async () => {
  const w = world({ rows: [{ from_path: '/old', to_path: '/blog' }] });
  const id = w.rows()[0].id;
  assert.equal((await call(w, { userId: 'ann', path: BASE })).status, 403);
  assert.equal((await call(w, { userId: 'ann', path: '/api/projects/other/redirects' })).body.data.redirects.length, 0);
  assert.equal((await call(w, { userId: 'ann', method: 'PATCH', path: `/api/projects/other/redirects/${id}`, body: { to: '/x' } })).status, 404);
  assert.equal((await call(w, { userId: 'ann', method: 'DELETE', path: `/api/projects/other/redirects/${id}` })).status, 404);
  assert.equal(w.rows()[0].to_path, '/blog');
  assert.equal((await call(w, { userId: 'viewer', method: 'POST', path: BASE, body: { from: '/z', to: '/blog' } })).status, 403);
  assert.equal((await call(w, { userId: 'viewer', path: BASE })).body.data.canEdit, false);
});

test('another module\'s /api/projects path falls through', async () => {
  const w = world();
  assert.equal((await call(w, { path: '/api/projects/delray/shares' })).handled, false);
});

// ----------------------------------------------------------- serving side

test('serving: database rows win; a host with none falls back to the code table; a failed read never throws', async () => {
  const w = world();
  const { resolveRedirect, clearCache } = w.store;
  const loaded = new Map([['/course/fees', '/from-the-database']]);
  clearCache();
  assert.equal(await resolveRedirect('www.delraytennis.com', '/Course/Fees/', { loader: async () => ({ projectId: 'delray', map: loaded }) }), '/from-the-database');
  // The code table's own answer for this path is not used once the project has rows.
  clearCache();
  assert.equal(await resolveRedirect('delraytennis.com', '/programs/junior', { loader: async () => ({ projectId: 'delray', map: loaded }) }), null);
  // No rows yet: today's answer from lib/siteRedirects.mjs.
  clearCache();
  assert.equal(await resolveRedirect('delraytennis.com', '/course/fees', { loader: async () => ({ projectId: 'delray', map: null }) }), '/course-fees');
  // A failing read is logged and the request still gets the code table's answer.
  clearCache();
  const realError = console.error;
  console.error = () => {};
  try {
    assert.equal(await resolveRedirect('delraytennis.com', '/course/fees', { loader: async () => { throw new Error('db down'); } }), '/course-fees');
  } finally { console.error = realError; }
  clearCache();
});

test('serving: a saved change shows within the cache window, and sooner when saved on this server', async () => {
  const w = world();
  const { resolveRedirect, clearCache, CACHE_TTL_MS } = w.store;
  clearCache();
  let calls = 0;
  const loader = async () => { calls += 1; return { projectId: 'delray', map: new Map([['/a', `/v${calls}`]]) }; };
  assert.equal(await resolveRedirect('delraytennis.com', '/a', { now: 1000, loader }), '/v1');
  assert.equal(await resolveRedirect('delraytennis.com', '/a', { now: 1000 + CACHE_TTL_MS - 1, loader }), '/v1');
  assert.equal(calls, 1, 'a page view inside the window is not another database read');
  assert.equal(await resolveRedirect('delraytennis.com', '/a', { now: 1000 + CACHE_TTL_MS + 1, loader }), '/v2');
  assert.ok(CACHE_TTL_MS <= 60 * 1000, 'a save must show within a minute');
  clearCache();
});

test('serving: the real loader reads the project\'s rows through the database', async () => {
  const w = world({ rows: [{ from_path: '/course/fees', to_path: '/course-fees' }] });
  const projectsPath = require.resolve('../../lib/projectsStore.js');
  const realProjects = require.cache[projectsPath];
  require.cache[projectsPath] = {
    id: projectsPath, filename: projectsPath, loaded: true,
    exports: { findProjectByDomain: async (d) => (d === 'delraytennis.com' ? { ok: true, data: PROJECTS.delray } : { ok: false, status: 404, error: 'none' }) },
  };
  try {
    w.store.clearCache();
    assert.equal(await w.store.resolveRedirect('delraytennis.com', '/course/fees'), '/course-fees');
    w.rows().length = 0;
    w.store.clearCache();
    // Row deleted: the host now has no rows, so the code table answers again.
    assert.equal(await w.store.resolveRedirect('delraytennis.com', '/course/fees'), '/course-fees');
    w.rows().push({ id: 'x1', project_id: 'delray', owner_user_id: 'rich', from_path: '/other', to_path: '/blog', created_at: 't', updated_at: 't' });
    w.store.clearCache();
    assert.equal(await w.store.resolveRedirect('delraytennis.com', '/course/fees'), null, 'with rows of its own, the database is the whole answer');
  } finally {
    if (realProjects) require.cache[projectsPath] = realProjects; else delete require.cache[projectsPath];
    w.store.clearCache();
  }
});

test('GET lists the pages and blog posts the editor offers as destinations (SC-958)', async () => {
  const w = world({ pages: ['about', 'blog'], posts: ['spring-clinic'] });
  const out = await call(w, { path: BASE });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual(out.body.data.destinations.pages, ['about', 'blog']);
  assert.deepEqual(out.body.data.destinations.posts, ['spring-clinic']);
  assert.equal(out.body.data.destinations.readFailed, false);
});
