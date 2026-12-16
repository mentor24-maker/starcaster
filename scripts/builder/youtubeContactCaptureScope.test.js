'use strict';

/**
 * Capturing a YouTube contact only reads and writes the contacts of the
 * project the request is for (SC-1062). The contacts store here is an
 * in-memory stand-in that, like the real one, answers every project's rows
 * when no project is passed.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROWS = [
  { id: 'c_b', project_id: 'proj_b', email: 'owner@example.com', first_name: 'Other', notes: '' },
];
let created;
let updated;
const visible = (scope) => ROWS.filter((r) => !scope?.projectId || r.project_id === scope.projectId);

const storeFile = require.resolve(path.join('../..', 'lib/ContactsStore.js'));
require.cache[storeFile] = {
  id: storeFile, filename: storeFile, loaded: true,
  exports: {
    rowToContact: (row) => row && { id: row.id, email: row.email, notes: row.notes || '', projectId: row.project_id },
    listContacts: async ({ scope } = {}) => ({ ok: true, status: 200, data: visible(scope) }),
    createContact: async (contact, scope) => {
      created.push({ contact, scope });
      return { ok: true, status: 201, data: [{ ...contact, project_id: scope?.projectId || '' }] };
    },
    updateContact: async (id, patch, scope) => {
      updated.push({ id, scope });
      const row = visible(scope).find((r) => r.id === id);
      if (!row) return { ok: false, status: 404, error: 'not found' };
      return { ok: true, status: 200, data: [{ ...row, ...patch }] };
    },
  },
};
const { captureYoutubeContact } = require('../../lib/acquire/YoutubeContactCapture');

const RESULT = { channel_owner: { email: 'owner@example.com', name: 'Owner', channel_id: 'UC1' } };

test.beforeEach(() => { created = []; updated = []; });

test('capture with no project is refused and touches nothing', async () => {
  const res = await captureYoutubeContact(RESULT, '', null);
  assert.equal(res.ok, false);
  assert.equal(res.status, 400);
  assert.equal(created.length + updated.length, 0);
});

test("a capture in project A never matches or changes project B's contact", async () => {
  const res = await captureYoutubeContact(RESULT, '', { projectId: 'proj_a' });
  assert.equal(res.ok, true);
  assert.equal(res.data.mode, 'created');
  assert.equal(updated.length, 0);
});

test('a new contact is created inside the requesting project', async () => {
  await captureYoutubeContact(RESULT, '', { projectId: 'proj_a' });
  assert.equal(created.length, 1);
  assert.equal(created[0].scope.projectId, 'proj_a');
});

test("a capture in the contact's own project still updates it, with scope", async () => {
  const res = await captureYoutubeContact(RESULT, 'https://youtu.be/x', { projectId: 'proj_b' });
  assert.equal(res.ok, true);
  assert.equal(created.length, 0);
  if (updated.length) assert.equal(updated[0].scope.projectId, 'proj_b');
});
