'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const lib = require(path.join(__dirname, '..', '..', 'lib', 'assetReferenceRewrite'));
const { rewriteAssetReferences, buildReplacementMap, rewriteNode, describeRewrite } = lib;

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
  const live = new Map(pages.map((p) => [p.id, p]));
  const liveSections = new Map(sections.map((s) => [s.id, s]));
  return {
    pageWrites, sectionWrites, live,
    deps: {
      listPages: async (limit, scope) => {
        assert.strictEqual(typeof limit, 'number', 'limit comes first');
        return { ok: true, data: [...live.values()].filter((p) => p.projectId === scope.projectId) };
      },
      getPage: async (id) => ({ ok: true, data: live.get(String(id)) }),
      updatePage: async (id, input) => {
        if (failUpdateFor === id) return { ok: false, status: 500, error: 'db down' };
        assert.ok(Array.isArray(input.layoutSections), 'layoutSections is the ARRAY');
        pageWrites.push(id);
        live.set(id, { ...live.get(id), ...input, layoutSections: dropSectionsOn === id ? [] : input.layoutSections });
        return { ok: true, data: live.get(id) };
      },
      listSavedSections: async () => ({ ok: true, data: [...liveSections.values()] }),
      getSavedSection: async (id) => ({ ok: true, data: liveSections.get(id) }),
      updateSavedSection: async (id, input) => {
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
      { id: 'a', name: 'Footer', section: { modules: [{ html: `<img src="${OLD}">` }] } },
      { id: 'b', name: 'Untouched', section: { modules: [] } },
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
