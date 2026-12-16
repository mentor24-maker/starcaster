'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * Three places used to treat "the database refused / could not be read" as
 * "nothing there" (DOCTRINE 5.21):
 *   1. Facebook Page disconnect answered "deleted" when the delete failed.
 *   2. Saving the support email/phone merged over an EMPTY blob when the read
 *      failed, replacing the client's whole site-settings record.
 *   3. Deleting a project treated a failed "used by another project?" read as
 *      "unused" and deleted the picture.
 * "Not there" (a missing table or column) stays a pass; "could not tell" never.
 */

const ROOT = '../../lib/';
const paths = {
  supabase: require.resolve(ROOT + 'supabase.js'),
  scope: require.resolve(ROOT + 'projectScope.js'),
  cipher: require.resolve(ROOT + 'channelsCipher.js'),
  creds: require.resolve(ROOT + 'projectSocialCredentialsStore.js'),
  deleteStore: require.resolve(ROOT + 'projectDeleteStore.js'),
  projects: require.resolve(ROOT + 'projectsStore.js'),
  siteSettings: require.resolve(ROOT + 'projectSiteSettingsStore.js'),
};

function load(targets, supabaseStub, extraStubs = {}) {
  const all = new Set([...Object.values(paths), ...Object.keys(extraStubs)]);
  const saved = new Map();
  for (const p of all) saved.set(p, require.cache[p]);
  require.cache[paths.supabase] = { id: paths.supabase, filename: paths.supabase, loaded: true, exports: supabaseStub };
  for (const [p, exp] of Object.entries(extraStubs)) require.cache[p] = { id: p, filename: p, loaded: true, exports: exp };
  for (const t of targets) delete require.cache[paths[t]];
  const mods = targets.map((t) => require(paths[t]));
  return {
    mods,
    restore() { for (const [p, m] of saved) { if (m) require.cache[p] = m; else delete require.cache[p]; } },
  };
}

test('Facebook disconnect: a refused delete is an error, not "disconnected"', async () => {
  const { mods: [store], restore } = load(['creds'], {
    isConfigured: () => true,
    tableConfig: () => ({ projectSocialCredentials: 'project_social_credentials' }),
    sbQuery: async ({ method }) => (method === 'DELETE'
      ? { ok: false, status: 500, error: 'connection reset' }
      : { ok: true, status: 200, data: [] }),
  });
  try {
    const res = await store.deleteFacebookPage('proj_1');
    assert.equal(res.ok, false);
    assert.match(res.error, /connection reset/);
  } finally { restore(); }
});

test('Facebook disconnect: a missing table is a pass, a good delete is a pass', async () => {
  for (const del of [
    { ok: false, status: 404, error: 'relation "project_social_credentials" does not exist' },
    { ok: true, status: 204, data: [] },
  ]) {
    const { mods: [store], restore } = load(['creds'], {
      isConfigured: () => true,
      tableConfig: () => ({ projectSocialCredentials: 'project_social_credentials' }),
      sbQuery: async ({ method }) => (method === 'DELETE' ? del : { ok: true, status: 200, data: [] }),
    });
    try {
      const res = await store.deleteFacebookPage('proj_1');
      assert.equal(res.ok, true);
    } finally { restore(); }
  }
});

function deleteStub(readResult, deletes) {
  return {
    isConfigured: () => true,
    tableConfig: () => ({ assets: 'assets', contacts: 'contacts', messagingTweets: 'messaging_tweets' }),
    sbQuery: async ({ method, table, query }) => {
      if (method === 'DELETE') { deletes.push(`${table}?${query}`); return { ok: true, status: 204, data: [] }; }
      if (table === 'assets') return { ok: true, status: 200, data: [{ id: 7 }] };
      if (table === 'messaging_tweets') return readResult(table, query);
      return { ok: true, status: 200, data: [] };
    },
  };
}
const scopeStub = {
  scopedListQuery: async (_t, q) => q, scopedIdQuery: async (_t, q) => q,
  scopedInsertRow: async (_t, r) => r, scopedPatchRow: async () => ({ ok: true, data: [] }),
};

test('project delete: a failed "used elsewhere?" read deletes nothing', async () => {
  const deletes = [];
  const { mods: [store], restore } = load(['deleteStore'],
    deleteStub(() => ({ ok: false, status: 500, error: 'timeout' }), deletes),
    { [paths.scope]: scopeStub });
  try {
    const res = await store.purgeProjectAssociatedData('proj_1');
    assert.equal(res.ok, false, 'the purge stops and says so');
    assert.equal(deletes.filter((d) => d.startsWith('assets?')).length, 0, 'no picture deleted');
  } finally { restore(); }
});

test('project delete: a missing table/column on that read is still a pass', async () => {
  const deletes = [];
  const { mods: [store], restore } = load(['deleteStore'],
    deleteStub(() => ({ ok: false, status: 400, error: 'column "image_asset_id" does not exist' }), deletes),
    { [paths.scope]: scopeStub });
  try {
    const res = await store.purgeProjectAssociatedData('proj_1');
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(deletes.filter((d) => d.startsWith('assets?')).length, 1, 'unshared picture is deleted');
  } finally { restore(); }
});

test('site settings: a failed read leaves the stored record untouched', async () => {
  const writes = [];
  const supabase = {
    isConfigured: () => true,
    tableConfig: () => ({}),
    sbQuery: async ({ method, table, query }) => {
      if (method === 'PATCH') { writes.push(query); return { ok: true, status: 200, data: [{ id: 'proj_1' }] }; }
      if (table === 'app_app_project_memberships' || /memberships/.test(table)) {
        return { ok: true, status: 200, data: [{ project_id: 'proj_1', user_id: 'u1', role: 'owner', status: 'active' }] };
      }
      if (/select=id,site_settings/.test(query || '')) return { ok: false, status: 500, error: 'timeout' };
      return { ok: true, status: 200, data: [{ id: 'proj_1', name: 'P', slug: 'p', created_by_user_id: 'u1' }] };
    },
  };
  const { mods: [store], restore } = load(['projects'], supabase);
  try {
    const res = await store.updateProjectForUser('proj_1', { supportEmail: 'help@example.com' }, 'u1');
    assert.equal(res.ok, false, 'the save reports the failure');
    assert.equal(writes.length, 0, 'nothing was written over the client record');
  } finally { restore(); }
});
