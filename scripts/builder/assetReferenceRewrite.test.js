'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const lib = require(path.join(__dirname, '..', '..', 'lib', 'assetReferenceRewrite'));
const { rewriteAssetReferences, buildReplacementMap, rewriteNode, stillHolds, describeRewrite } = lib;

const OLD = 'https://x.public.blob.vercel-storage.com/old.png';
const OLD_800 = 'https://x.public.blob.vercel-storage.com/old-800.webp';
const OLD_THUMB = 'https://x.public.blob.vercel-storage.com/old-thumb.jpg';
const NEW = 'https://x.public.blob.vercel-storage.com/new.png';
const NEW_800 = 'https://x.public.blob.vercel-storage.com/new-800.webp';
const NEW_THUMB = 'https://x.public.blob.vercel-storage.com/new-thumb.jpg';

const oldAsset = {
  location: OLD, thumbnailLocation: OLD_THUMB,
  renditions: [{ w: 800, format: 'webp', url: OLD_800 }, { w: 400, format: 'webp', url: 'https://x.public.blob.vercel-storage.com/old-400.webp' }],
};
const newAsset = { location: NEW, thumbnailLocation: NEW_THUMB, renditions: [{ w: 800, format: 'webp', url: NEW_800 }] };

function fakeStores({ pages, sections = [], failUpdateFor = null, dropSectionsOn = null }) {
  const pageWrites = [];
  const sectionWrites = [];
  const pageOptions = [];
  const live = new Map(pages.map((p) => [p.id, p]));
  const liveSections = new Map(sections.map((s) => [s.id, s]));
  return {
    pageWrites, sectionWrites, pageOptions, live,
    deps: {
      listPages: async (limit, scope) => {
        assert.strictEqual(typeof limit, 'number', 'limit comes first');
        return { ok: true, data: [...live.values()].filter((p) => p.projectId === scope.projectId) };
      },
      getPage: async (id) => ({ ok: true, data: live.get(String(id)) }),
      updatePage: async (id, input, _scope, options = {}) => {
        pageOptions.push(options);
        if (failUpdateFor === id) return { ok: false, status: 500, error: 'db down' };
        assert.ok(Array.isArray(input.layoutSections), 'layoutSections is the ARRAY');
        pageWrites.push(id);
        live.set(id, { ...live.get(id), ...input, layoutSections: dropSectionsOn === id ? [] : input.layoutSections });
        return { ok: true, data: live.get(id) };
      },
      listSavedSections: async () => ({ ok: true, data: [...liveSections.values()] }),
      getSavedSection: async (id) => ({ ok: true, data: liveSections.get(id) }),
      // Same rule as the real store (staleSaveRefusal): a save that does not
      // name the version it started from is refused with 409.
      updateSavedSection: async (id, input, _scope, options = {}) => {
        if (!String(options?.expectedUpdatedAt || '').trim() && !options?.overwrite && !options?.unread) {
          return { ok: false, status: 409, error: 'This save did not say which version of the section it started from, so nothing was saved.' };
        }
        sectionWrites.push(id);
        liveSections.set(id, { ...liveSections.get(id), section: input.section });
        return { ok: true, data: liveSections.get(id) };
      },
    },
  };
}

const scope = { projectId: 'p1' };
const page = (id, extra = {}) => ({
  id, name: `Page ${id}`, projectId: 'p1', theme: { color: 'red' }, pageBackground: { color: 'blue' },
  layoutSections: [{ title: 'S', modules: [{ type: 'image', settings: { src: OLD } }] }], ...extra,
});

test('the replacement map covers file, thumbnail and scaled copies, with fallbacks', () => {
  const map = buildReplacementMap(oldAsset, newAsset);
  assert.strictEqual(map.get('x.public.blob.vercel-storage.com/old.png'), NEW);
  assert.strictEqual(map.get('x.public.blob.vercel-storage.com/old-thumb.jpg'), NEW_THUMB);
  assert.strictEqual(map.get('x.public.blob.vercel-storage.com/old-800.webp'), NEW_800);
  // no matching new 400 copy: falls back to the full-size new file
  assert.strictEqual(map.get('x.public.blob.vercel-storage.com/old-400.webp'), NEW);
});

test('addresses are swapped in plain fields, rich-text HTML, CSS url() and across protocol/query', () => {
  const map = buildReplacementMap(oldAsset, newAsset);
  const node = {
    a: `${OLD}?v=3`,
    b: OLD.replace('https:', ''),
    html: `<p><img src="${OLD}"> <a href='${OLD_800}'>x</a></p>`,
    css: { backgroundImage: `url("${OLD_THUMB}")` },
    other: 'https://example.com/keep.png',
  };
  const { value, changed } = rewriteNode(node, map);
  assert.strictEqual(changed, true);
  assert.strictEqual(value.a, NEW);
  assert.strictEqual(value.b, NEW);
  assert.strictEqual(value.html, `<p><img src="${NEW}"> <a href='${NEW_800}'>x</a></p>`);
  assert.strictEqual(value.css.backgroundImage, `url("${NEW_THUMB}")`);
  assert.strictEqual(value.other, 'https://example.com/keep.png');
  assert.strictEqual(node.a, `${OLD}?v=3`, 'input is not mutated');
});

test('only pages that use the asset are written; others and other projects are untouched', async () => {
  const s = fakeStores({
    pages: [
      page('1'),
      page('2', { layoutSections: [{ title: 'S', modules: [{ type: 'image', settings: { src: 'https://example.com/z.png' } }] }] }),
      page('3', { projectId: 'p2' }),
      page('4', { layoutSections: [], pageBackground: { image: OLD }, theme: { logo: OLD_THUMB } }),
    ],
  });
  const r = await rewriteAssetReferences(oldAsset, newAsset, scope, s.deps);
  assert.deepStrictEqual(s.pageWrites.sort(), ['1', '4']);
  assert.strictEqual(r.pagesUpdated, 2);
  assert.deepStrictEqual(r.failed, []);
  assert.strictEqual(s.live.get('3').layoutSections[0].modules[0].settings.src, OLD);
  assert.strictEqual(s.live.get('4').pageBackground.image, NEW);
  assert.strictEqual(s.live.get('4').theme.logo, NEW_THUMB);
});

test('nothing is lost: sections, pageBackground and theme read back the same except the address', async () => {
  const p = page('1', { layoutSections: [{ title: 'A', modules: [{ type: 'image', settings: { src: OLD } }] }, { title: 'B', modules: [] }] });
  const s = fakeStores({ pages: [p] });
  await rewriteAssetReferences(oldAsset, newAsset, scope, s.deps);
  const after = s.live.get('1');
  assert.strictEqual(after.layoutSections.length, 2);
  assert.deepStrictEqual(after.pageBackground, { color: 'blue' });
  assert.deepStrictEqual(after.theme, { color: 'red' });
  assert.strictEqual(JSON.stringify(after.layoutSections).replace(NEW, OLD), JSON.stringify(p.layoutSections));
});

test('a page with several copies of one saved section counts once and every copy is updated', async () => {
  const copy = { title: 'Hero', modules: [{ type: 'image', settings: { src: OLD } }] };
  const s = fakeStores({ pages: [page('1', { layoutSections: [copy, copy, copy] })] });
  const r = await rewriteAssetReferences(oldAsset, newAsset, scope, s.deps);
  assert.strictEqual(r.pagesUpdated, 1);
  assert.strictEqual(JSON.stringify(s.live.get('1').layoutSections).includes('old.png'), false);
});

test('saved sections are rewritten and read back', async () => {
  const s = fakeStores({
    pages: [],
    sections: [
      { id: 'a', name: 'Footer', updatedAt: '2026-12-24T10:00:00Z', section: { modules: [{ html: `<img src="${OLD}">` }] } },
      { id: 'b', name: 'Untouched', updatedAt: '2026-12-24T10:00:00Z', section: { modules: [] } },
    ],
  });
  const r = await rewriteAssetReferences(oldAsset, newAsset, scope, s.deps);
  assert.deepStrictEqual(s.sectionWrites, ['a']);
  assert.strictEqual(r.sectionsUpdated, 1);
  assert.match(describeRewrite(r), /1 saved section/);
});

test('a page that cannot be written is named and never counted as updated', async () => {
  const s = fakeStores({ pages: [page('1'), page('2')], failUpdateFor: '2' });
  const r = await rewriteAssetReferences(oldAsset, newAsset, scope, s.deps);
  assert.strictEqual(r.pagesUpdated, 1);
  assert.strictEqual(r.failed.length, 1);
  assert.strictEqual(r.failed[0].name, 'Page 2');
  assert.match(describeRewrite(r), /Could not update: Page 2/);
});

test('a write that loses sections is reported as failed, not as success', async () => {
  const s = fakeStores({ pages: [page('1')], dropSectionsOn: '1' });
  const r = await rewriteAssetReferences(oldAsset, newAsset, scope, s.deps);
  assert.strictEqual(r.pagesUpdated, 0);
  assert.strictEqual(r.failed.length, 1);
});

test('a store that throws or refuses to list does not throw out of the function', async () => {
  const r = await rewriteAssetReferences(oldAsset, newAsset, scope, {
    listPages: async () => { throw new Error('boom'); },
    listSavedSections: async () => ({ ok: false, error: 'nope' }),
  });
  assert.strictEqual(r.pagesUpdated, 0);
  assert.strictEqual(r.failed.length, 2);
});

test('replacing with the same address does nothing', async () => {
  const s = fakeStores({ pages: [page('1')] });
  const r = await rewriteAssetReferences({ location: OLD }, { location: OLD }, scope, s.deps);
  assert.strictEqual(s.pageWrites.length, 0);
  assert.strictEqual(r.pagesUpdated, 0);
});

test('a saved section is refused by the real store rule unless the save names its version', async () => {
  const s = fakeStores({
    pages: [],
    sections: [{ id: 'a', name: 'Footer', updatedAt: '2026-12-24T10:00:00Z', section: { modules: [{ html: `<img src="${OLD}">` }] } }],
  });
  const r = await rewriteAssetReferences(oldAsset, newAsset, scope, s.deps);
  assert.strictEqual(r.sectionsUpdated, 1, 'the fake refuses a save with no expectedUpdatedAt, so this proves the call sends it');
  // and a section with no date is named, never counted
  const s2 = fakeStores({ pages: [], sections: [{ id: 'z', name: 'No date', section: { modules: [{ html: `<img src="${OLD}">` }] } }] });
  const r2 = await rewriteAssetReferences(oldAsset, newAsset, scope, s2.deps);
  assert.strictEqual(r2.sectionsUpdated, 0);
  assert.strictEqual(r2.failed[0].name, 'No date');
});

test('with no project in scope nothing is listed or written', async () => {
  const s = fakeStores({ pages: [page('1')] });
  let listed = false;
  for (const bad of [{ projectId: '' }, null, {}]) {
    const r = await rewriteAssetReferences(oldAsset, newAsset, bad, {
      ...s.deps, listPages: async () => { listed = true; return { ok: true, data: [page('1')] }; },
    });
    assert.strictEqual(r.failed.length, 1);
    assert.strictEqual(r.failed[0].kind, 'scan');
    assert.strictEqual(r.pagesUpdated, 0);
  }
  assert.strictEqual(listed, false);
  assert.strictEqual(s.pageWrites.length, 0);
});

test('srcset lists are rewritten, keeping each size descriptor', () => {
  const map = buildReplacementMap(oldAsset, newAsset);
  const html = `<img srcset="${OLD_800} 800w, ${OLD} 1600w, https://example.com/keep.png 2x" src="${OLD}">`;
  const { value, changed } = rewriteNode(html, map);
  assert.strictEqual(changed, true);
  assert.strictEqual(value, `<img srcset="${NEW_800} 800w, ${NEW} 1600w, https://example.com/keep.png 2x" src="${NEW}">`);
});

test('a page is re-read before writing, and the save names the version it read', async () => {
  const s = fakeStores({ pages: [page('1', { updatedAt: 'T1' })] });
  const listedCopy = s.live.get('1');
  // somebody saves between the list and the write: the fresh copy has a new section
  const fresh = { ...listedCopy, updatedAt: 'T2', layoutSections: [...listedCopy.layoutSections, { title: 'New', modules: [] }] };
  const deps = { ...s.deps, getPage: async () => ({ ok: true, data: fresh }) };
  await rewriteAssetReferences(oldAsset, newAsset, scope, deps);
  assert.strictEqual(s.pageOptions[0].expectedUpdatedAt, 'T2');
  assert.strictEqual(s.live.get('1').layoutSections.length, 2, 'the newer section is kept, not overwritten by the listed copy');
});

test('a page whose re-read throws is named and the run carries on', async () => {
  const { deps } = fakeStores({ pages: [page('1'), page('2')] });
  let calls = 0;
  const getPage = deps.getPage;
  deps.getPage = async (id, s) => { calls += 1; if (calls === 1) throw new Error('boom'); return getPage(id, s); };
  const r = await rewriteAssetReferences(oldAsset, newAsset, scope, deps);
  assert.strictEqual(r.failed.length, 1);
  assert.strictEqual(r.failed[0].id, '1');
  assert.strictEqual(r.failed[0].error, 'boom');
  assert.strictEqual(r.pagesUpdated, 1);
});

test('addresses inside a module item list (JSON held in one text field) are swapped, and the list still parses', async () => {
  const items = JSON.stringify([
    { imageUrl: OLD, caption: 'one' },
    { imageUrl: OLD_800, caption: 'two' },
    { imageUrl: 'https://other.example/keep.png', caption: 'three' },
  ]);
  const page = { sections: [{ modules: [{ type: 'carousel', settings: { items } }] }] };
  const map = buildReplacementMap(oldAsset, newAsset);
  const r = rewriteNode(page, map);
  assert.strictEqual(r.changed, true);
  const out = JSON.parse(r.value.sections[0].modules[0].settings.items);
  assert.strictEqual(out.length, 3);
  assert.strictEqual(out[0].imageUrl, NEW);
  assert.strictEqual(out[1].imageUrl, NEW_800);
  assert.strictEqual(out[2].imageUrl, 'https://other.example/keep.png');
  assert.strictEqual(stillHolds(r.value, map), false);

  // An untouched list is the very same text, byte for byte.
  const untouched = { items: '[ {"imageUrl":"https://other.example/a.png"} ]' };
  const u = rewriteNode(untouched, map);
  assert.strictEqual(u.changed, false);
  assert.strictEqual(u.value, untouched);

  // Through the real flow: the page is written, counted and the read-back sees no old address.
  const stores = fakeStores({ pages: [{ id: 'p1', projectId: 'proj', name: 'Cup', layoutSections: [{ modules: [{ type: 'carousel', settings: { items } }] }], pageBackground: {}, theme: {}, updatedAt: 't1' }] });
  const res = await rewriteAssetReferences(oldAsset, newAsset, { projectId: 'proj' }, stores.deps);
  assert.strictEqual(res.pagesUpdated, 1);
  assert.deepStrictEqual(res.failed, []);
  assert.strictEqual(JSON.parse(stores.live.get('p1').layoutSections[0].modules[0].settings.items)[0].imageUrl, NEW);
});
