'use strict';

/**
 * The older public contact form address (POST /api/contact) gets the same
 * guards as the newer one: a page-visit stamp, a shared speed limit, a real
 * email check — and a submission never edits a person already on file.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeFormVisitStamp } = require('../../lib/formVisitStamp');

function swapModules(modules) {
  const saved = new Map();
  for (const [relative, exports] of Object.entries(modules)) {
    const file = require.resolve(`../../${relative}`);
    saved.set(file, require.cache[file]);
    if (exports) require.cache[file] = { id: file, filename: file, loaded: true, exports };
    else delete require.cache[file];
  }
  return () => {
    for (const [file, previous] of saved) {
      if (previous) require.cache[file] = previous;
      else delete require.cache[file];
    }
  };
}

const quiet = async (run) => {
  const original = console.warn;
  console.warn = () => {};
  try { await run(); } finally { console.warn = original; }
};

function loadRoute({ limited = false } = {}) {
  const created = [];
  const options = [];
  const restore = swapModules({
    'lib/ContactsStore.js': {
      createContact: async (row, scope, opts) => { created.push(row); options.push(opts); return { ok: true, status: 200, data: row }; },
    },
    'lib/publicSiteHostBinding.js': { resolvePublicProjectForRequest: async () => ({ ok: true, projectId: 'proj_1' }) },
    'lib/sharedRateLimit.js': { allowShared: async () => !limited },
    'lib/activityLog.js': { logActivity: () => {} },
    'routes/contacts.js': null,
  });
  const route = require('../../routes/contacts.js');
  async function submit(body) {
    const res = { statusCode: 0, body: '', setHeader() {}, end(chunk) { this.body = chunk || ''; } };
    const req = { method: 'POST', url: '/api/contact', headers: { host: 'tenant.example.com' }, socket: { remoteAddress: '203.0.113.5' }, body };
    await route.handle(req, res, '/api/contact', 'POST');
    return { status: res.statusCode, payload: JSON.parse(res.body) };
  }
  return { submit, created, options, restore };
}

const goodStamp = () => makeFormVisitStamp(Date.now() - 10_000);
const good = (extra = {}) => ({ email: 'a@example.com', firstName: 'A', _stamp: goodStamp(), ...extra });

test('a submission with no stamp is not stored', async () => {
  const app = loadRoute();
  try {
    await quiet(async () => {
      const answer = await app.submit({ email: 'a@example.com' });
      assert.equal(answer.status, 400);
      assert.equal(app.created.length, 0);
    });
  } finally { app.restore(); }
});

test('a forged or too-fast stamp is thanked and not stored', async () => {
  const app = loadRoute();
  try {
    await quiet(async () => {
      for (const stamp of ['1.forged', makeFormVisitStamp(Date.now())]) {
        const answer = await app.submit(good({ _stamp: stamp }));
        assert.equal(answer.status, 200);
      }
      assert.equal(app.created.length, 0);
    });
  } finally { app.restore(); }
});

test('over the speed limit nothing is stored', async () => {
  const app = loadRoute({ limited: true });
  try {
    const answer = await app.submit(good());
    assert.equal(answer.status, 200);
    assert.equal(app.created.length, 0);
  } finally { app.restore(); }
});

test('an address that is not an email is refused', async () => {
  const app = loadRoute();
  try {
    const answer = await app.submit(good({ email: 'not an email' }));
    assert.equal(answer.status, 400);
    assert.equal(app.created.length, 0);
  } finally { app.restore(); }
});

test('a good submission is stored, and asks the store not to edit an existing person', async () => {
  const app = loadRoute();
  try {
    const answer = await app.submit(good());
    assert.equal(answer.status, 200);
    assert.equal(app.created.length, 1);
    assert.deepEqual(app.options[0], { keepExistingPerson: true });
  } finally { app.restore(); }
});

test('a public submission for an email another project holds leaves that person unchanged', async () => {
  const people = [{ id: 'p1', email: 'a@example.com', first_name: 'Real', last_name: 'Person', phone: '555' }];
  const updates = [];
  const memberships = [];
  const realPeople = require('../../lib/peopleStore.js');
  const restore = swapModules({
    'lib/peopleStore.js': {
      ...realPeople,
      supportsPeopleTable: async () => true,
      findPersonByEmail: async (email) => ({ ok: true, status: 200, data: people.find((p) => p.email === email) || null }),
      createPerson: async () => ({ ok: true }),
      updatePerson: async (id, patch) => { updates.push({ id, patch }); return { ok: true }; },
    },
    'lib/projectScope.js': {
      ...require('../../lib/projectScope.js'),
      scopedInsertRow: async (table, row) => ({ ...row }),
    },
    'lib/supabase.js': {
      ...require('../../lib/supabase.js'),
      sbQuery: async ({ method, body, query }) => {
        if (method === 'POST') { memberships.push(body[0]); return { ok: true, status: 201, data: [{ ...body[0], people: people[0] }] }; }
        return { ok: true, status: 200, data: [] }; // no membership in this project yet
      },
    },
    'lib/ContactsStore.js': null,
  });
  try {
    const { createContact } = require('../../lib/ContactsStore.js');
    const submission = { id: 'c1', email: 'a@example.com', first_name: '', last_name: '', phone: '', contact_type: 'lead' };
    const kept = await createContact(submission, { projectId: 'proj_2', userId: '' }, { keepExistingPerson: true });
    assert.equal(kept.ok, true);
    assert.equal(updates.length, 0, 'the shared person was not edited');
    assert.equal(memberships.length, 1, 'but this project got its own link');
    assert.equal(memberships[0].person_id, 'p1');
    // The signed-in path is unchanged: it still updates.
    await createContact({ ...submission, id: 'c2', first_name: 'New' }, { projectId: 'proj_2', userId: 'u' });
    assert.equal(updates.length, 1);
  } finally { restore(); }
});
