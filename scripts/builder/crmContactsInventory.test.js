'use strict';

// CRM overhaul 1 of 7, slice A (SC-1139): the contact inventory must never
// turn "this login cannot see the table" into "0 people", and must say what
// "the same person" meant.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const inv = require('../../lib/crmContactsInventory');

test('a table the login cannot see is never counted as zero', () => {
  // Row-level security on, no read rule, no bypass: the incident shape.
  const blind = inv.visibility({ exists: true, rls: true, hasPolicy: false, bypass: false });
  assert.equal(blind.countable, false);
  assert.match(blind.why, /zero rows/);
  assert.equal(inv.visibility({ exists: true, rls: true, hasPolicy: true, bypass: false }).countable, true);
  assert.equal(inv.visibility({ exists: true, rls: true, hasPolicy: false, bypass: true }).countable, true);
  assert.equal(inv.visibility({ exists: true, rls: false, hasPolicy: false, bypass: false }).countable, true);
});

test('a missing table, or no facts at all, cannot be counted', () => {
  assert.equal(inv.visibility({ exists: false }).countable, false);
  assert.equal(inv.visibility(undefined).countable, false);
  assert.equal(inv.visibility(null).countable, false);
});

test('same person means same address, ignoring capitals and spaces', () => {
  const m = inv.matchPeople(
    ['Ann@x.com', ' bob@x.com', 'ann@x.com', '', null],
    ['ANN@x.com ', 'cy@x.com', 'cy@x.com', 'not-an-address'],
  );
  assert.equal(m.crmRows, 5);
  assert.equal(m.crmPeople, 2); // ann, bob
  assert.equal(m.repeatedInCrm, 1); // ann twice
  assert.equal(m.noAddressCrm, 2);
  assert.equal(m.legacyPeople, 2); // ann, cy
  assert.equal(m.repeatedInLegacy, 1); // cy twice
  assert.equal(m.noAddressLegacy, 1);
  assert.equal(m.inBoth, 1); // ann
});

test('two empty lists match nobody', () => {
  const m = inv.matchPeople([], []);
  assert.equal(m.inBoth, 0);
  assert.equal(m.crmPeople, 0);
});

test('the scan finds the real readers of both lists, and not itself', () => {
  const root = path.resolve(__dirname, '..', '..');
  const scan = inv.scanSources(root);
  const by = inv.groupByTouch(scan);
  const names = (t) => by[t].map((f) => f.file);
  assert.ok(names('crm_contacts').includes('lib/crmContactsStore.js'));
  assert.ok(names('contacts').includes('lib/ContactsStore.js'));
  assert.ok(names('api:/api/crm').includes('public/js/crm.js'));
  assert.ok(names('api:/api/contacts').includes('public/js/contacts.js'));
  assert.ok(!scan.files.some((f) => f.file === 'lib/crmContactsInventory.js'));
  assert.deepEqual(scan.unreadable, []);
});
