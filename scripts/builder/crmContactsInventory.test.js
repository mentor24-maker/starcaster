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

test('a form-submissions file is not filed under bookings just for holding a crm_contact_id', () => {
  const root = path.resolve(__dirname, '..', '..');
  const by = inv.groupByTouch(inv.scanSources(root));
  const bookingFiles = by.bookings.map((f) => f.file);
  assert.ok(bookingFiles.includes('lib/bookingStore.js'));
  assert.ok(!bookingFiles.includes('lib/crmFormSubmissionsStore.js'));
  assert.ok(by.crm_form_submissions.map((f) => f.file).includes('lib/crmFormSubmissionsStore.js'));
});

test('one side can be tallied alone, so a blind side does not blank the other', () => {
  const crmOnly = inv.matchPeople(['a@x.com', '', 'a@x.com'], []);
  assert.equal(crmOnly.crmPeople, 1);
  assert.equal(crmOnly.noAddressCrm, 1);
  assert.equal(crmOnly.repeatedInCrm, 1);
  assert.equal(inv.matchPeople([], ['b@x.com', null]).noAddressLegacy, 1);
});

test('the read-rule check counts only SELECT or ALL policies, not INSERT-only ones', () => {
  const src = require('node:fs').readFileSync(path.resolve(__dirname, '..', 'crm_contacts_inventory.mjs'), 'utf8');
  assert.match(src, /p\.cmd in \('SELECT','ALL'\)/);
});

test('an older contact whose address lives on the linked person is counted with it', () => {
  // lib/ContactsStore.js writes contacts.email = null when a row has a person_id.
  const addrs = inv.legacyAddresses([
    { email: null, person_email: ' Ann@X.com ' },
    { email: 'bob@x.com', person_email: null },
    { email: null, person_email: null },
    { email: 'old@x.com', person_email: '' },
  ]);
  const m = inv.matchPeople(['ann@x.com'], addrs);
  assert.equal(m.legacyRows, 4);
  assert.equal(m.legacyPeople, 3);
  assert.equal(m.noAddressLegacy, 1);
  assert.equal(m.inBoth, 1);
});

test('the older-list query joins people and checks it is readable', () => {
  const src = require('node:fs').readFileSync(path.resolve(__dirname, '..', 'crm_contacts_inventory.mjs'), 'utf8');
  assert.match(src, /left join public\.people p on p\.id = c\.person_id/);
  assert.match(src, /'contacts', 'people'/);
});
