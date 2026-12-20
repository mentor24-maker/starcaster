'use strict';
// A shared section saved from a copy older than the stored one must be refused,
// and the editor's own second save must still go through. Runs against the local
// JSON store (no Supabase), the same comparison the database path uses.
const test = require('node:test');
const assert = require('node:assert/strict');

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
const store = require('../../lib/builderSavedSectionsStore');
const fsBytes = require('fs');
const pathBytes = require('path');
// The local store rewrites its tracked JSON file; put back the exact original bytes.
const STORE_FILE = pathBytes.join(__dirname, '..', '..', 'data', 'builder_saved_sections.json');
const originalBytes = fsBytes.existsSync(STORE_FILE) ? fsBytes.readFileSync(STORE_FILE) : null;
test.after(() => { if (originalBytes) fsBytes.writeFileSync(STORE_FILE, originalBytes); });

const section = (title) => ({ id: 'sec_stale_test', title, layout: 'single', widthMode: 'contained', modules: [] });

test('stale section save is refused; current and repeat saves succeed', async (t) => {
  const created = await store.createSavedSection({ name: 'Stale test header', section: section('one') }, null);
  assert.ok(created.ok, 'create works');
  const id = created.data.id;
  t.after(() => store.deleteSavedSection(id, null));
  const opened = created.data.updatedAt;
  await new Promise((r) => setTimeout(r, 5));

  const first = await store.updateSavedSection(id, { name: 'Tab one', section: section('tab one') }, null, { expectedUpdatedAt: opened });
  assert.equal(first.ok, true);
  await new Promise((r) => setTimeout(r, 5));

  // Second tab still holds the date it opened with.
  const stale = await store.updateSavedSection(id, { name: 'Tab two', section: section('tab two') }, null, { expectedUpdatedAt: opened });
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 409);
  assert.equal(stale.code, 'STALE_EDITOR');
  const afterRefusal = (await store.getSavedSection(id, null)).data;
  assert.equal(afterRefusal.name, 'Tab one');
  assert.equal(afterRefusal.section.title, 'tab one');

  // Same editor saving again with the date the last save returned.
  await new Promise((r) => setTimeout(r, 5));
  const second = await store.updateSavedSection(id, { name: 'Tab one again', section: section('again') }, null, { expectedUpdatedAt: first.data.updatedAt });
  assert.equal(second.ok, true);

  // Explicit overwrite and a caller that never read the section both go through.
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await store.updateSavedSection(id, { name: 'forced', section: section('forced') }, null, { expectedUpdatedAt: opened, overwrite: true })).ok, true);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await store.updateSavedSection(id, { name: 'blind', section: section('blind') }, null, { unread: true })).ok, true);

  // Leaving the date out is not "no opinion".
  for (const options of [undefined, {}, { expectedUpdatedAt: '' }]) {
    const res = await store.updateSavedSection(id, { name: 'no date', section: section('no date') }, null, options);
    assert.equal(res.ok, false);
    assert.equal(res.code, 'STALE_EDITOR');
  }
  assert.equal((await store.getSavedSection(id, null)).data.name, 'blind');
});

test('the route refuses a stale save before anything is propagated', async () => {
  const fs = require('fs');
  const src = fs.readFileSync(require('path').join(__dirname, '../../routes/builder.js'), 'utf8');
  const start = src.indexOf("savedSectionMatch && requestMethod === 'PATCH'");
  const block = src.slice(start, src.indexOf("savedSectionMatch && requestMethod === 'DELETE'"));
  assert.ok(block.includes('expectedUpdatedAt'), 'route passes the loaded date to the store');
  assert.ok(block.indexOf("'STALE_EDITOR'") !== -1 && block.indexOf("'STALE_EDITOR'") < block.indexOf('propagateCanonicalSection('), 'refusal comes before propagation');
});

test('the section editor recognises the server refusal wording', () => {
  const fs = require('fs');
  const path = require('path');
  const modal = fs.readFileSync(path.join(__dirname, '../../components/builder/saved-section-editor-modal.tsx'), 'utf8');
  const prefix = /STALE_SECTION_SAVE_PREFIX = "([^"]+)"/.exec(modal)?.[1];
  assert.ok(prefix, 'modal names the prefix');
  const storeSrc = fs.readFileSync(path.join(__dirname, '../../lib/builderSavedSectionsStore.js'), 'utf8');
  assert.ok(storeSrc.includes(prefix), 'the store says exactly that sentence');
});
