'use strict';

/**
 * SC-991 — the DM list: reading a connections export, importing it without
 * duplicates or lost ticks, and the tick that survives a reload.
 *
 * The fake database reads its schema from docs/SQL/social_contacts_setup.sql,
 * so dropping a tenant column from the SQL fails here (landmine 12), and every
 * assertion reads the TABLE, not the store's own answer.
 */

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..', '..');
const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
const supabasePath = require.resolve('../../lib/supabase.js');
const scopePath = require.resolve('../../lib/projectScope.js');
const storePath = require.resolve('../../lib/socialContactsStore.js');
const { readContactsCsv } = require('../../lib/socialContactsImport.js');

const LINKEDIN = [
  'Notes:',
  '"When exporting your connection data, you may notice that some of the email addresses are missing."',
  '',
  'First Name,Last Name,URL,Email Address,Company,Position,Connected On',
  'Ada,Lovelace,https://www.linkedin.com/in/ada-lovelace,,Analytical Engines,Founder,01 Jan 2026',
  'Grace,Hopper,https://www.linkedin.com/in/grace-hopper/,,US Navy,"Rear Admiral, Computing",02 Jan 2026',
  'Alan,Turing,https://www.linkedin.com/in/alan-turing,,,,03 Jan 2026',
  ',,https://www.linkedin.com/in/nobody,,,,04 Jan 2026',
  'Linus,Torvalds,,,,,05 Jan 2026',
  'Ada,Lovelace,https://linkedin.com/in/ada-lovelace/?utm=x,,,,06 Jan 2026',
].join('\r\n');

function world() {
  const sql = fs.readFileSync(path.join(ROOT, 'docs', 'SQL', 'social_contacts_setup.sql'), 'utf8');
  const db = createFakeDb(parseSchemaText(sql));
  require.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: { isConfigured: () => true, tableConfig: () => ({ socialContacts: 'social_contacts' }), sbQuery: db.sbQuery },
  };
  delete require.cache[scopePath];
  delete require.cache[storePath];
  const store = require('../../lib/socialContactsStore.js');
  return { db, store, rows: () => db.data.get('social_contacts') };
}

const SCOPE = { projectId: 'delray', userId: 'rich' };

test('a LinkedIn export is read past its note lines; blanks and repeats are accounted for', () => {
  const read = readContactsCsv(LINKEDIN);
  assert.equal(read.ok, true);
  assert.deepEqual(read.contacts.map((c) => c.name), ['Ada Lovelace', 'Grace Hopper', 'Alan Turing']);
  assert.equal(read.contacts[0].headline, 'Founder · Analytical Engines');
  assert.equal(read.contacts[1].headline, 'Rear Admiral, Computing · US Navy');
  assert.equal(read.contacts[0].profileUrl, 'https://www.linkedin.com/in/ada-lovelace');
  assert.equal(read.repeats, 1);
  assert.deepEqual(read.skipped.map((s) => s.reason.replace(/ for .*/, '')), ['no name', 'no profile link or handle']);
  assert.equal(read.total, 5 + 1);
});

test('REFUSED: a file with no name column names the columns it did find', () => {
  const read = readContactsCsv('Foo,Bar\n1,2\n');
  assert.equal(read.ok, false);
  assert.match(read.error, /No name column/);
  assert.match(read.error, /Foo, Bar/);
});

test('different Facebook people on profile.php?id= are different people; tracking params are ignored', () => {
  const read = readContactsCsv([
    'Name,URL',
    'Amy,https://www.facebook.com/profile.php?id=111',
    'Ben,https://www.facebook.com/profile.php?id=222',
    'Amy again,https://facebook.com/profile.php?id=111&fbclid=abc&utm_source=x',
  ].join('\n'));
  assert.equal(read.ok, true);
  assert.deepEqual(read.contacts.map((c) => c.name), ['Amy', 'Ben']);
  assert.equal(read.repeats, 1);
  assert.notEqual(read.contacts[0].identityKey, read.contacts[1].identityKey);
});

test('the no-name-column message lists the widest row, not a notes line', () => {
  const read = readContactsCsv('Notes:\nFoo,Bar,Baz\n1,2,3\n');
  assert.equal(read.ok, false);
  assert.match(read.error, /Foo, Bar, Baz/);
});

test('a handle-only file (Bluesky style) imports by handle', () => {
  const read = readContactsCsv('Display Name,Handle\nAda,@Ada.bsky.social\n');
  assert.equal(read.ok, true);
  assert.equal(read.contacts[0].identityKey, 'ada.bsky.social');
});

test('import adds rows with BOTH tenant columns; the same file again adds 0 and keeps ticks', async () => {
  const w = world();
  const first = await w.store.importContacts({ platform: 'linkedin', csv: LINKEDIN }, SCOPE);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.data.added, 3);
  assert.equal(first.data.alreadyHad, 0);
  assert.equal(first.data.skipped.length, 2);
  assert.equal(w.rows().length, 3);
  for (const row of w.rows()) {
    assert.equal(row.project_id, 'delray');
    assert.equal(row.owner_user_id, 'rich');
    assert.equal(row.platform, 'LinkedIn');
  }

  const ada = w.rows().find((r) => r.name === 'Ada Lovelace');
  const ticked = await w.store.setSelected(ada.id, true, SCOPE);
  assert.equal(ticked.ok, true);
  assert.equal(w.rows().find((r) => r.id === ada.id).selected, true);

  const again = await w.store.importContacts({ platform: 'LinkedIn', csv: LINKEDIN }, SCOPE);
  assert.equal(again.data.added, 0);
  assert.equal(again.data.alreadyHad, 3);
  assert.equal(w.rows().length, 3);
  assert.equal(w.rows().find((r) => r.id === ada.id).selected, true, 'a re-import must not lose a tick');

  const listed = await w.store.listContacts(undefined, SCOPE);
  assert.deepEqual(listed.data.filter((c) => c.selected).map((c) => c.name), ['Ada Lovelace']);
});

test('the same link on another platform is a different person row', async () => {
  const w = world();
  const csv = 'Name,URL\nAda,https://example.com/ada\n';
  await w.store.importContacts({ platform: 'LinkedIn', csv }, SCOPE);
  const other = await w.store.importContacts({ platform: 'Other', csv }, SCOPE);
  assert.equal(other.data.added, 1);
  assert.equal(w.rows().length, 2);
});

test('projects never see each other; a tick in another project is refused', async () => {
  const w = world();
  await w.store.importContacts({ platform: 'LinkedIn', csv: LINKEDIN }, SCOPE);
  const mine = w.rows()[0];
  const theirs = { projectId: 'other', userId: 'ann' };
  assert.equal((await w.store.listContacts(undefined, theirs)).data.length, 0);
  const sneaky = await w.store.setSelected(mine.id, true, theirs);
  assert.equal(sneaky.ok, false);
  assert.equal(sneaky.status, 404);
  assert.equal(w.rows().find((r) => r.id === mine.id).selected, false);
});

test('REFUSED: no project, a bad platform, an empty file, a non-boolean tick', async () => {
  const w = world();
  assert.equal((await w.store.listContacts(undefined, { projectId: '' })).ok, false);
  assert.match((await w.store.importContacts({ platform: 'MySpace', csv: 'Name,URL\na,b.c' }, SCOPE)).error, /platform must be one of/);
  assert.equal((await w.store.importContacts({ platform: 'X', csv: '  ' }, SCOPE)).ok, false);
  assert.equal((await w.store.setSelected('x', 'yes', SCOPE)).ok, false);
  assert.equal((await w.store.listContacts(SCOPE)).ok, false, 'a scope in the limit slot is refused, not answered unscoped');
});

test('a list longer than one database page is read in full', async () => {
  const w = world();
  const lines = ['Name,URL'];
  for (let i = 0; i < 1250; i += 1) lines.push(`Person ${String(i).padStart(4, '0')},https://example.com/p${i}`);
  const out = await w.store.importContacts({ platform: 'Other', csv: lines.join('\n') }, SCOPE);
  assert.equal(out.data.added, 1250);
  const listed = await w.store.listContacts(undefined, SCOPE);
  assert.equal(listed.data.length, 1250);
});
