'use strict';

// Changing a project's address, name, logo, switched-on modules and platform
// support settings needs the project's owner or admin (or a platform owner or
// admin). A plain member may change only the description and time zone.

const test = require('node:test');
const assert = require('node:assert/strict');

function loadStore(role, projectRow) {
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
    if (/select=(\*|id,site_settings)&id=eq\.mine/.test(query)) return { ok: true, status: 200, data: [projectRow || { id: 'mine', name: 'Mine', slug: 'mine' }] };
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
  const { store, writes } = loadStore('member', { id: 'mine', name: 'Mine', slug: 'mine', domain: 'mine.test' });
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

test('a member who saves the whole Settings form with only the description changed: it saves, restricted fields untouched', async () => {
  const row = { id: 'mine', name: 'Mine', slug: 'mine', domain: 'mine.test', project_url: 'https://mine.test', timezone: 'UTC', description: 'old', site_settings: { supportEmail: 'help@a.test', supportPhone: '555' } };
  const { store, writes } = loadStore('member', row);
  const res = await store.updateProjectForUser('mine', {
    name: 'Mine', slug: 'mine', domain: 'Mine.test', description: 'new', projectUrl: 'https://mine.test',
    timezone: 'UTC', supportEmail: 'HELP@a.test', supportPhone: '555',
  }, 'u9');
  assert.equal(res.ok, true, res.error);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].description, 'new');
});

test('the same full form with the domain changed is still refused for a member', async () => {
  const row = { id: 'mine', name: 'Mine', slug: 'mine', domain: 'mine.test', project_url: 'https://mine.test' };
  const { store, writes } = loadStore('member', row);
  const res = await store.updateProjectForUser('mine', { name: 'Mine', slug: 'mine', domain: 'other.test', description: 'x' }, 'u9');
  assert.equal(res.status, 403);
  assert.deepEqual(writes, []);
});

test('a member cannot slip a logo or favicon in through the second spelling of the key', async () => {
  const { store, writes } = loadStore('member', { id: 'mine', name: 'Mine', slug: 'mine' });
  for (const patch of [
    { logoDataUrl: null, logo_data_url: 'https://evil.test/l.png' },
    { faviconDataUrl: null, favicon_data_url: 'https://evil.test/f.png' },
  ]) {
    const res = await store.updateProjectForUser('mine', patch, 'u9');
    assert.equal(res.status, 403, JSON.stringify(patch));
  }
  assert.deepEqual(writes, []);
});

test('a member cannot set the Default URL to the old copy held in the website column', async () => {
  const { store, writes } = loadStore('member', { id: 'mine', name: 'Mine', slug: 'mine', project_url: 'https://real.test', website: 'https://old.test' });
  const res = await store.updateProjectForUser('mine', { projectUrl: 'https://old.test' }, 'u9');
  assert.equal(res.status, 403);
  assert.deepEqual(writes, []);
});

test('a member saving the whole form on a project with a legacy-shaped slug is not refused for the slug', async () => {
  const { store, writes } = loadStore('member', { id: 'mine', name: 'Mine', slug: 'My_Legacy_Slug' });
  const res = await store.updateProjectForUser('mine', { name: 'Mine', slug: 'My_Legacy_Slug', description: 'new words' }, 'u9');
  assert.equal(res.ok, true);
  assert.equal(writes.length, 1);
});
