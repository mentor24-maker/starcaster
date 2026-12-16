'use strict';

// Changing a project's address, name, logo, switched-on modules and platform
// support settings needs the project's owner or admin (or a platform owner or
// admin). A plain member may change only the description and time zone.

const test = require('node:test');
const assert = require('node:assert/strict');

function loadStore(role) {
  for (const key of Object.keys(require.cache)) if (key.includes('/lib/')) delete require.cache[key];
  const supabase = require('../../lib/supabase');
  const writes = [];
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ table, query, method, body }) => {
    if (/memberships/i.test(table)) return { ok: true, status: 200, data: [{ project_id: 'mine', user_id: 'u9', role, status: 'active' }] };
    if (method === 'PATCH') {
      writes.push(body);
      return { ok: true, status: 200, data: [{ id: 'mine', name: body.name || 'Mine', slug: 'mine', domain: body.domain ?? '', description: body.description || '', timezone: body.timezone || 'UTC' }] };
    }
    if (/select=\*&id=eq\.mine/.test(query)) return { ok: true, status: 200, data: [{ id: 'mine', name: 'Mine', slug: 'mine' }] };
    return { ok: true, status: 200, data: [] };
  };
  return { store: require('../../lib/projectsStore'), writes };
}

test('a plain member cannot change the domain: refused, nothing written', async () => {
  const { store, writes } = loadStore('member');
  const res = await store.updateProjectForUser('mine', { domain: 'example.com' }, 'u9');
  assert.equal(res.ok, false);
  assert.equal(res.status, 403);
  assert.match(res.error, /owner or an admin/);
  assert.deepEqual(writes, []);
});

test('a plain member cannot change name, slug, logo, Default URL or modules', async () => {
  const { store, writes } = loadStore('member');
  for (const patch of [
    { name: 'X' }, { slug: 'x' }, { logoDataUrl: 'https://a.test/l.png' }, { faviconDataUrl: 'https://a.test/f.png' },
    { projectUrl: 'https://a.test' }, { enabledModules: { blog: false } }, { domain: '' },
    { name: 'X', description: 'sneaked in beside an allowed field' },
  ]) {
    const res = await store.updateProjectForUser('mine', patch, 'u9');
    assert.equal(res.status, 403, JSON.stringify(patch));
  }
  assert.deepEqual(writes, []);
});

test('a plain member may still change description and time zone', async () => {
  const { store, writes } = loadStore('member');
  const res = await store.updateProjectForUser('mine', { description: 'hello', timezone: 'America/Denver' }, 'u9');
  assert.equal(res.ok, true);
  assert.equal(writes.length, 1);
});

test('a project owner and a project admin can change the domain', async () => {
  for (const role of ['owner', 'admin']) {
    const { store, writes } = loadStore(role);
    const res = await store.updateProjectForUser('mine', { domain: 'example.com' }, 'u9');
    assert.equal(res.ok, true, role);
    assert.equal(writes[0].domain, 'example.com');
  }
});

test('a platform owner or admin who is only a member of the project can change it', async () => {
  const { store, writes } = loadStore('member');
  const res = await store.updateProjectForUser('mine', { domain: 'example.com' }, 'u9', { platformAdmin: true });
  assert.equal(res.ok, true);
  assert.equal(writes.length, 1);
});

test('the route passes the platform-admin verdict, and reports a refusal as 403 FORBIDDEN', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../routes/projects.js'), 'utf8');
  assert.match(src, /updateProjectForUser\(projectId, body, userId, \{ platformAdmin: isPlatformAdmin\(req\) \}\)/);
  assert.match(src, /result\.status === 403 \? 'FORBIDDEN'/);
});
