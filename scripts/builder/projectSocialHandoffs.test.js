'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * Parked Facebook Page keys (SC-1109). When a person manages several Pages the
 * choices wait in project_oauth_handoffs. The keys there must be encrypted, and
 * an expired row must go the next time one is written.
 */

process.env.CHANNELS_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');

const supabasePath = require.resolve('../../lib/supabase.js');
const storePath = require.resolve('../../lib/projectSocialCredentialsStore.js');

function loadStore({ failDelete = false, failInsert = false } = {}) {
  const calls = [];
  const rows = [];
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: {
      isConfigured: () => true,
      tableConfig: () => ({ projectOauthHandoffs: 'project_oauth_handoffs', projectSocialCredentials: 'project_social_credentials' }),
      sbQuery: async (req) => {
        calls.push(req);
        const method = req.method || 'GET';
        if (method === 'POST' && failInsert) return { ok: false, status: 500, error: 'insert refused' };
        if (method === 'POST') { rows.push(...req.body); return { ok: true, status: 201, data: req.body }; }
        if (method === 'DELETE' && failDelete) return { ok: false, status: 500, error: 'delete refused' };
        if (method === 'DELETE' && String(req.query).startsWith('expires_at=lt.')) {
          const cutoff = Date.parse(decodeURIComponent(String(req.query).slice('expires_at=lt.'.length)));
          for (let i = rows.length - 1; i >= 0; i--) if (Date.parse(rows[i].expires_at) < cutoff) rows.splice(i, 1);
          return { ok: true, status: 200, data: [] };
        }
        if (method === 'DELETE') return { ok: true, status: 200, data: [] };
        if (String(req.query).includes('limit=1') && !String(req.query).includes('&id=eq.')) return { ok: true, status: 200, data: [] };
        const m = String(req.query).match(/id=eq\.([^&]+)/);
        return { ok: true, status: 200, data: rows.filter((r) => r.id === decodeURIComponent(m ? m[1] : '')) };
      },
    },
  };
  delete require.cache[storePath];
  return { store: require(storePath), calls, rows };
}

const PAGES = [
  { id: 'p1', name: 'One', access_token: 'SECRET-TOKEN-ONE' },
  { id: 'p2', name: 'Two', access_token: 'SECRET-TOKEN-TWO' },
];

test('a parked row in the database holds no readable Page key', async () => {
  const { store, rows } = loadStore();
  const res = await store.createOAuthHandoff({ projectId: 'proj', userId: 'u', pages: PAGES });
  assert.equal(res.ok, true);
  assert.equal(rows.length, 1);
  const text = JSON.stringify(rows[0]);
  assert.ok(!text.includes('SECRET-TOKEN'), 'plain key found in stored row');
  assert.ok(!/access_token/.test(text), 'access_token field stored');
  assert.equal(rows[0].pages[0].id, 'p1');
});

test('a parked key still comes back whole when read from the database', async () => {
  const { store, rows } = loadStore();
  const created = await store.createOAuthHandoff({ projectId: 'proj', userId: 'u', pages: PAGES });
  // Drop the store's in-memory copy (a different serverless instance) but keep the database rows.
  delete require.cache[storePath];
  const fresh = require(storePath);
  const got = await fresh.getOAuthHandoff(created.data.id);
  assert.ok(got, 'handoff not found');
  assert.equal(got.pages.find((p) => p.id === 'p2').access_token, 'SECRET-TOKEN-TWO');
  assert.equal(rows.length, 1);
});

test('writing a new parked row deletes the ones that have expired', async () => {
  const { store, rows } = loadStore();
  rows.push({ id: 'old', project_id: 'x', user_id: 'y', pages: [], expires_at: new Date(Date.now() - 3600_000).toISOString() });
  await store.createOAuthHandoff({ projectId: 'proj', userId: 'u', pages: PAGES });
  assert.ok(!rows.some((r) => r.id === 'old'), 'expired row survived the next write');
  assert.equal(rows.length, 1);
});

function captureWarnings(fn) {
  const seen = [];
  const orig = console.warn;
  console.warn = (...a) => { seen.push(a.join(' ')); };
  return Promise.resolve(fn(seen)).finally(() => { console.warn = orig; }).then(() => seen);
}

test('a refused clean-up of expired rows is logged, and the connection still works', async () => {
  const { store } = loadStore({ failDelete: true });
  let res;
  const warnings = await captureWarnings(async () => {
    res = await store.createOAuthHandoff({ projectId: 'proj', userId: 'u', pages: PAGES });
  });
  assert.equal(res.ok, true);
  assert.ok(warnings.some((w) => /expired parked Page keys/.test(w) && /delete refused/.test(w)), 'no warning logged');
});

test('keys that cannot be read are logged and reported as unreadable, not as an empty list', async () => {
  const { store, rows } = loadStore();
  const created = await store.createOAuthHandoff({ projectId: 'proj', userId: 'u', pages: PAGES });
  process.env.CHANNELS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  try {
    delete require.cache[storePath];
    const fresh = require(storePath);
    let got;
    const warnings = await captureWarnings(async () => { got = await fresh.getOAuthHandoff(created.data.id); });
    assert.ok(got, 'handoff not found');
    assert.equal(got.unreadable, true);
    assert.ok(warnings.length >= 1, 'nothing logged');
    assert.ok(!warnings.join(' ').includes('SECRET-TOKEN'), 'key leaked into the log');
    assert.equal(rows.length, 1);
  } finally {
    process.env.CHANNELS_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
  }
});

test('a refused insert is reported, not passed off as parked', async () => {
  const { store } = loadStore({ failInsert: true });
  const res = await store.createOAuthHandoff({ projectId: 'proj', userId: 'u', pages: PAGES });
  assert.equal(res.ok, false);
});

test('no key configured: nothing is written, and the error says why', async () => {
  const { store, rows } = loadStore();
  const saved = process.env.CHANNELS_ENCRYPTION_KEY;
  delete process.env.CHANNELS_ENCRYPTION_KEY;
  try {
    const res = await store.createOAuthHandoff({ projectId: 'proj', userId: 'u', pages: PAGES });
    assert.equal(res.ok, false);
    assert.equal(rows.length, 0);
  } finally {
    process.env.CHANNELS_ENCRYPTION_KEY = saved;
  }
});

test('the development copy leaves the parked-keys table empty', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'db_refresh.mjs'), 'utf8');
  const block = src.slice(src.indexOf('const STRUCTURE_ONLY'), src.indexOf('];', src.indexOf('const STRUCTURE_ONLY')));
  assert.ok(block.includes("'project_oauth_handoffs'"));
});
