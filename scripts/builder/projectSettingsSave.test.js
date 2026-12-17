'use strict';

// Settings > Projects > Edit, Save Project (SC-1093). An empty Default URL used
// to stop the whole form, so no field on it could be saved. These run the real
// click handler and the real store, not a copy of either.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../../public/js/settings.js'), 'utf8');

function between(start, end) {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `not found in settings.js: ${start}`);
  const to = source.indexOf(end, from);
  assert.ok(to > from, `not found after it: ${end}`);
  return source.slice(from, to);
}

// Press Save with these values in the form; report what was sent and shown.
async function pressSave(fields) {
  const calls = [];
  const shown = [];
  let click = null;
  const value = (v) => ({ value: v });
  const els = {
    settingsProjectDetailsName: value('Press Play'),
    settingsProjectDetailsSlug: value('press-play'),
    settingsProjectDetailsDescription: value(fields.description || ''),
    settingsProjectDefaultUrlInput: value(fields.projectUrl || ''),
    settingsProjectTimezoneSelect: value('UTC'),
    settingsProjectSupportEmail: value(''),
    settingsProjectSupportPhone: value(''),
  };
  const App = {
    components: {
      Toast: { dismiss: () => shown.push('cleared') },
      SavedNotice: { show: (text) => shown.push(text) },
    },
  };
  const nothing = async () => {};
  const wire = new Function(
    'App', 'els', 'byId', 'notify', 'api', 'getSettingsDetailProjectId', 'getProjectDetailsDomainInput',
    'flushPendingProjectBrandingUploads', 'mergeSavedProjectIntoState', 'refreshProjectContext',
    'renderProjectDetails', 'applyProjectToHeader',
    between('function normalizeProjectDefaultUrl', 'async function renderProjectMembers')
      + between("const settingsProjectDetailsSaveBtn = byId('settingsProjectDetailsSaveBtn');", 'if (els.settingsProjectLogoChooseBtn)'),
  );
  wire(
    App, els, () => ({ addEventListener: (_type, fn) => { click = fn; } }),
    (text) => shown.push(text),
    async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return { project: { id: 'p1' } }; },
    () => 'p1', () => value(fields.domain || ''),
    nothing, nothing, nothing, nothing, nothing,
  );
  await click();
  return { calls, shown };
}

test('clearing the custom domain and the Default URL together is sent to the server', async () => {
  const { calls, shown } = await pressSave({ domain: '', projectUrl: '', description: 'new words' });
  assert.equal(calls.length, 1, `nothing was sent; the screen said: ${shown.join(' / ')}`);
  assert.equal(calls[0].body.domain, '');
  assert.equal(calls[0].body.projectUrl, '');
  assert.equal(calls[0].body.description, 'new words');
  assert.equal(shown.at(-1), 'Project saved');
});

test('a Default URL that is not a web address is still refused', async () => {
  const { calls, shown } = await pressSave({ projectUrl: 'not a url' });
  assert.equal(calls.length, 0);
  assert.match(shown.at(-1), /Default URL must be a valid URL/);
});

test('each press of Save clears the previous message before anything else', async () => {
  for (const projectUrl of ['', 'not a url']) {
    assert.equal((await pressSave({ projectUrl })).shown[0], 'cleared');
  }
});

function loadStore() {
  for (const key of Object.keys(require.cache)) if (key.includes('/lib/')) delete require.cache[key];
  const supabase = require('../../lib/supabase');
  const row = { id: 'mine', name: 'Mine', slug: 'mine', domain: 'mine.test', project_url: 'https://mine.test', website: 'https://mine.test' };
  const writes = [];
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ table, method, body }) => {
    if (/memberships/i.test(table)) return { ok: true, status: 200, data: [{ project_id: 'mine', user_id: 'u9', role: 'owner', status: 'active' }] };
    if (method === 'PATCH') { writes.push(body); return { ok: true, status: 200, data: [{ ...row, ...body }] }; }
    return { ok: true, status: 200, data: [row] };
  };
  return { store: require('../../lib/projectsStore'), writes };
}

test('the store clears both stored copies of the Default URL', async () => {
  const { store, writes } = loadStore();
  const res = await store.updateProjectForUser('mine', { projectUrl: '', domain: '' }, 'u9');
  assert.equal(res.ok, true, res.error);
  assert.equal(writes[0].project_url, '');
  assert.equal(writes[0].website, '');
  assert.equal(writes[0].domain, '');
  assert.equal(res.data.projectUrl, '');
});

test('the store still refuses a Default URL that is not http(s)', async () => {
  const { store, writes } = loadStore();
  const res = await store.updateProjectForUser('mine', { projectUrl: 'ftp://mine.test' }, 'u9');
  assert.equal(res.status, 400);
  assert.deepEqual(writes, []);
});
