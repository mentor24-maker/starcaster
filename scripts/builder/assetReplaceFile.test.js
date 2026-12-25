'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { replaceAssetFile, parseSize, typeMismatch, hasNoStoredFile } = require(path.join(__dirname, '..', '..', 'lib', 'assetReplaceFile'));

const B64 = Buffer.from('new file bytes').toString('base64');

function fakeStore(rows) {
  // rows: { [projectId]: { [id]: row } } — a lookup in the wrong project reads as not found.
  const writes = [];
  const deleted = [];
  return {
    writes,
    deleted,
    deps: {
      getAssetById: async (id, scope) => {
        const row = rows[scope?.projectId]?.[id];
        return row ? { ok: true, status: 200, data: row } : { ok: false, status: 404, error: 'Asset not found' };
      },
      updateAsset: async (id, patch, scope) => {
        if (rows.__failUpdate) return { ok: false, status: 500, error: 'db down' };
        writes.push({ id, patch, scope });
        const row = { ...rows[scope.projectId][id], location: patch.location, size: patch.size };
        rows[scope.projectId][id] = row;
        return { ok: true, status: 200, data: [row] };
      },
      rowToAsset: (row) => ({ id: row.id, assetName: row.asset_name, location: row.location, size: row.size }),
      uploadAssetFile: async (input) => {
        if (rows.__failUpload) return { ok: false, status: 502, error: 'storage down' };
        return { ok: true, data: { location: `https://x.public.blob.vercel-storage.com/${input.fileName}`, sizeBytes: 14 } };
      },
      deleteUploadedAsset: async (loc) => { deleted.push(loc); return { ok: true }; },
      assetLocationInUse: async () => ({ ok: true, inUse: false }),
      rewriteAssetReferences: async () => ({ pagesUpdated: 0, sectionsUpdated: 0, pageNames: [], sectionNames: [], failed: [] }),
    },
  };
}

const pdfRow = () => ({
  id: 5, asset_name: 'Menu', asset_type: 'Lead Magnet', category: 'Docs', caption: 'cap', topic: 't',
  comments: 'c', tags: ['a'], location: 'https://x.public.blob.vercel-storage.com/old.pdf', size: 10,
});
const scope = { projectId: 'p1' };

test('replacing a PDF changes only location and size', async () => {
  const s = fakeStore({ p1: { 5: pdfRow() } });
  const r = await replaceAssetFile(5, { fileName: 'new.pdf', mimeType: 'application/pdf', fileBase64: B64 }, scope, s.deps);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(Object.keys(s.writes[0].patch).sort(), ['location', 'size']);
  assert.strictEqual(r.data.asset.location, 'https://x.public.blob.vercel-storage.com/new.pdf');
  assert.strictEqual(r.data.asset.size, 14);
  assert.strictEqual(r.data.asset.assetName, 'Menu');
});

test('a wrong kind of file is refused and nothing is uploaded or written', async () => {
  const s = fakeStore({ p1: { 5: pdfRow() } });
  let uploaded = false;
  s.deps.uploadAssetFile = async () => { uploaded = true; return { ok: true, data: {} }; };
  const r = await replaceAssetFile(5, { fileName: 'new.png', fileBase64: B64 }, scope, s.deps);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /PDF/);
  assert.strictEqual(uploaded, false);
  assert.strictEqual(s.writes.length, 0);
});

test('an asset from another project reads as 404 and nothing is written', async () => {
  const s = fakeStore({ p1: { 5: pdfRow() } });
  const r = await replaceAssetFile(5, { fileName: 'new.pdf', fileBase64: B64 }, { projectId: 'p2' }, s.deps);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 404);
  assert.strictEqual(s.writes.length, 0);
});

test('if the record update fails the result is a failure and the new file is removed', async () => {
  const rows = { p1: { 5: pdfRow() }, __failUpdate: true };
  const s = fakeStore(rows);
  const r = await replaceAssetFile(5, { fileName: 'new.pdf', fileBase64: B64 }, scope, s.deps);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 500);
  assert.strictEqual(s.deleted.length, 1);
});

test('a failed upload writes nothing', async () => {
  const s = fakeStore({ p1: { 5: pdfRow() }, __failUpload: true });
  const r = await replaceAssetFile(5, { fileName: 'new.pdf', fileBase64: B64 }, scope, s.deps);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(s.writes.length, 0);
});

test('image assets are sent to replace-image, not this path', async () => {
  const row = { ...pdfRow(), asset_type: 'Image' };
  const s = fakeStore({ p1: { 5: row } });
  const r = await replaceAssetFile(5, { fileName: 'a.png', fileBase64: B64 }, scope, s.deps);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 400);
});

test('a YouTube-link asset has no file to replace', async () => {
  const row = { ...pdfRow(), asset_type: 'Video', location: 'https://www.youtube.com/embed/abc' };
  const s = fakeStore({ p1: { 5: row } });
  const r = await replaceAssetFile(5, { fileName: 'a.mp4', fileBase64: B64 }, scope, s.deps);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /no file here/);
  assert.strictEqual(hasNoStoredFile('https://youtu.be/x'), true);
  assert.strictEqual(hasNoStoredFile('https://x.public.blob.vercel-storage.com/a.pdf'), false);
});

test('direct large-file path accepts only this app\'s blob host and a matching extension', async () => {
  const video = { ...pdfRow(), asset_type: 'Video', location: 'https://x.public.blob.vercel-storage.com/old.mp4' };
  const s = fakeStore({ p1: { 5: video } });
  const bad = await replaceAssetFile(5, { location: 'https://evil.example.com/a.mp4', size: 9 }, scope, s.deps);
  assert.strictEqual(bad.ok, false);
  const wrongExt = await replaceAssetFile(5, { location: 'https://x.public.blob.vercel-storage.com/a-AbCdEf123456.pdf', size: 9 }, scope, s.deps);
  assert.strictEqual(wrongExt.ok, false);
  assert.match(wrongExt.error, /Video/);
  const good = await replaceAssetFile(5, { location: 'https://x.public.blob.vercel-storage.com/new%20clip-AbCdEf123456.mp4', size: 9 }, scope, s.deps);
  assert.strictEqual(good.ok, true);
  assert.strictEqual(s.writes[0].patch.size, 9);
});

test('File assets accept any extension; typed assets do not', () => {
  assert.strictEqual(typeMismatch('File', 'x.zip'), '');
  assert.notStrictEqual(typeMismatch('Audio', 'x.mp4'), '');
});

test('a real direct upload address (top of the store, random suffix) is accepted; the old APP/Assets-only rule is gone', async () => {
  const video = { ...pdfRow(), asset_type: 'Video', location: 'https://x.public.blob.vercel-storage.com/old.mp4' };
  const s = fakeStore({ p1: { 5: video } });
  const r = await replaceAssetFile(5, { location: 'https://x.public.blob.vercel-storage.com/my%20clip-kQzXpLmNoPqR.mp4', size: 9 }, scope, s.deps);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(s.writes.length, 1);
  assert.strictEqual(s.deleted.length, 0);
});

test('a malformed address answers 400, not 500', async () => {
  const video = { ...pdfRow(), asset_type: 'Video', location: 'https://x.public.blob.vercel-storage.com/old.mp4' };
  const s = fakeStore({ p1: { 5: video } });
  const r = await replaceAssetFile(5, { location: 'https://x.public.blob.vercel-storage.com/a%E0.mp4', size: 9 }, scope, s.deps);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 400);
});

test('an old spelling of the type is read as the current type', async () => {
  const s = fakeStore({ p1: { 5: { ...pdfRow(), asset_type: 'document' } } });
  const r = await replaceAssetFile(5, { fileName: 'new.pdf', mimeType: 'application/pdf', fileBase64: B64 }, scope, s.deps);
  assert.strictEqual(r.ok, true, r.error);
});

const directVideo = () => ({ ...pdfRow(), asset_type: 'Video', location: 'https://x.public.blob.vercel-storage.com/old.mp4' });
const directLoc = 'https://x.public.blob.vercel-storage.com/new%20clip-AbCdEf123456.mp4';

test('direct path: a failed record update never removes anything from storage', async () => {
  const s = fakeStore({ p1: { 5: directVideo() }, __failUpdate: true });
  const r = await replaceAssetFile(5, { location: directLoc, size: 9 }, scope, s.deps);
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(s.deleted, []);
});

test('direct path: a size that is not a whole number of bytes is 400 and nothing is written', async () => {
  for (const size of [1e30, -1, 'abc', 1.5, '1e3', Infinity]) {
    const s = fakeStore({ p1: { 5: directVideo() } });
    const r = await replaceAssetFile(5, { location: directLoc, size }, scope, s.deps);
    assert.strictEqual(r.status, 400, `size ${String(size)}`);
    assert.strictEqual(s.writes.length, 0);
    assert.deepStrictEqual(s.deleted, []);
  }
  assert.strictEqual(parseSize(0), 0);
  assert.strictEqual(parseSize('4096'), 4096);
  assert.strictEqual(parseSize(undefined), 0);
});

test('direct path: an address another asset already uses is refused with 400', async () => {
  const s = fakeStore({ p1: { 5: directVideo() } });
  s.deps.assetLocationInUse = async () => ({ ok: true, inUse: true });
  const r = await replaceAssetFile(5, { location: directLoc, size: 9 }, scope, s.deps);
  assert.strictEqual(r.status, 400);
  assert.match(r.error, /already used/);
  assert.strictEqual(s.writes.length, 0);
  assert.deepStrictEqual(s.deleted, []);
});

test('direct path: if the in-use check cannot be answered nothing is written', async () => {
  const s = fakeStore({ p1: { 5: directVideo() } });
  s.deps.assetLocationInUse = async () => ({ ok: false, status: 502, error: 'db down' });
  const r = await replaceAssetFile(5, { location: directLoc, size: 9 }, scope, s.deps);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 502);
  assert.strictEqual(s.writes.length, 0);
});

test('the wrong-kind message uses "an" before a vowel', () => {
  assert.match(typeMismatch('Audio', 'x.mp4'), /This is an Audio asset/);
});
