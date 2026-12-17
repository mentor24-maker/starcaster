'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { vetMedia, sendSafeFile } = require('../../lib/safeFileResponse');
const { serveDriveFile, rowsMentionDriveId, driveAddressRefusal, assetAddressValues } = require('../../lib/driveFileAccess');
const { writeProjectFaviconResponse } = require('../../lib/projectFavicon');
const { fetchFromSourceUrl, extractDriveId } = require('../../lib/assetImageBytes');

const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(16)]);
const HTML = Buffer.from('<html><script>alert(1)</script></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');

function fakeRes() {
  const headers = {};
  return {
    headers, statusCode: 0, body: null,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    writeHead(code, h) { this.statusCode = code; for (const [k, v] of Object.entries(h || {})) headers[k.toLowerCase()] = v; },
    end(b) { this.body = b; },
  };
}

test('vetMedia refuses a web page, an SVG and a lying type', () => {
  assert.equal(vetMedia('text/html', HTML).ok, false);
  assert.equal(vetMedia('image/svg+xml', SVG).ok, false);
  assert.equal(vetMedia('image/png', HTML).ok, false, 'html claiming to be a png');
  assert.equal(vetMedia('application/octet-stream', HTML).ok, false);
  assert.equal(vetMedia('image/png', PNG).ok, true);
  assert.equal(vetMedia('application/octet-stream', PNG).contentType, 'image/png');
});

test('sendSafeFile always adds nosniff, a sandbox and a filename', () => {
  const res = fakeRes();
  assert.equal(sendSafeFile(res, { contentType: 'image/png', buffer: PNG }), true);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['content-security-policy'], 'sandbox');
  assert.match(res.headers['content-disposition'], /filename=/);
});

test('sendSafeFile refuses an HTML body and sends none of it', () => {
  const res = fakeRes();
  assert.equal(sendSafeFile(res, { contentType: 'text/html', buffer: HTML }), false);
  assert.equal(res.statusCode, 415);
  assert.ok(!String(res.body).includes('<script>'));
});

const DRIVE_ID = 'abcdefghij1234567890';
function driveDeps(overrides = {}) {
  const sent = [];
  return {
    sent,
    deps: {
      req: { headers: {} },
      fileId: DRIVE_ID,
      scope: { projectId: 'p1' },
      ownsFile: async () => true,
      fetchMedia: async () => ({ ok: true, status: 200, data: { contentType: 'image/png', buffer: PNG } }),
      sendErr: (res, status, message) => { sent.push([status, message]); res.statusCode = status; return true; },
      ...overrides,
    },
  };
}

test('a Drive id that belongs to no asset of the caller is refused and never fetched', async () => {
  let fetched = false;
  const { deps, sent } = driveDeps({
    ownsFile: async () => false,
    fetchMedia: async () => { fetched = true; return { ok: true, data: {} }; },
  });
  await serveDriveFile({ ...deps, res: fakeRes() });
  assert.equal(sent[0][0], 404);
  assert.equal(fetched, false);
});

test('a Drive ownership check that fails closes the door', async () => {
  const { deps, sent } = driveDeps({ ownsFile: async () => { throw new Error('db down'); } });
  await serveDriveFile({ ...deps, res: fakeRes() });
  assert.equal(sent[0][0], 404);
});

test('a Drive file that is really a web page is refused', async () => {
  const { deps } = driveDeps({
    fetchMedia: async () => ({ ok: true, status: 200, data: { contentType: 'text/html', buffer: HTML } }),
  });
  const res = fakeRes();
  await serveDriveFile({ ...deps, res });
  assert.equal(res.statusCode, 415);
});

test('a Drive file the caller owns is sent with the safe headers', async () => {
  const { deps } = driveDeps();
  const res = fakeRes();
  await serveDriveFile({ ...deps, res });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
});

test('Safari\'s first two-byte video request (bytes=0-1) is sent, not refused', async () => {
  const { deps } = driveDeps({
    req: { headers: { range: 'bytes=0-1' } },
    fetchMedia: async () => ({ ok: true, status: 206, data: { contentType: 'video/mp4', buffer: Buffer.from([0, 0]), contentRange: 'bytes 0-1/5000' } }),
  });
  const res = fakeRes();
  await serveDriveFile({ ...deps, res });
  assert.equal(res.statusCode, 206);
  assert.equal(res.headers['content-range'], 'bytes 0-1/5000');
});

test('a two-byte opening slice of a web page or an untyped file is still refused', async () => {
  for (const contentType of ['text/html', 'application/octet-stream']) {
    const { deps } = driveDeps({
      req: { headers: { range: 'bytes=0-1' } },
      fetchMedia: async () => ({ ok: true, status: 206, data: { contentType, buffer: Buffer.from('<h'), contentRange: 'bytes 0-1/5000' } }),
    });
    const res = fakeRes();
    await serveDriveFile({ ...deps, res });
    assert.equal(res.statusCode, 415, contentType);
  }
});

test('rowsMentionDriveId matches only the id named, in either address style', () => {
  assert.equal(rowsMentionDriveId([{ location: `/api/assets/drive-file/${DRIVE_ID}` }], DRIVE_ID), true);
  assert.equal(rowsMentionDriveId([{ location: 'https://x/y.png' }], DRIVE_ID), false);
  assert.equal(rowsMentionDriveId([{ location: `https://drive.google.com/file/d/${DRIVE_ID}/view` }], DRIVE_ID), true);
  assert.equal(rowsMentionDriveId([{ location: DRIVE_ID }], 'x'), false);
});

test('a favicon set to an outside address is fetched, never redirected to', async () => {
  const res = fakeRes();
  const out = await writeProjectFaviconResponse(res, { faviconDataUrl: 'https://evil.example/x.png' }, {
    fetchSource: async () => ({ ok: true, data: { buffer: PNG, contentType: 'image/png' } }),
  });
  assert.equal(out.served, 'bytes');
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers.location, undefined);
});

test('a favicon that is an SVG or a web page falls back to the default picture', async () => {
  for (const [buffer, contentType] of [[SVG, 'image/svg+xml'], [HTML, 'text/html']]) {
    const res = fakeRes();
    const out = await writeProjectFaviconResponse(res, { faviconDataUrl: 'data:image/svg+xml;base64,AAAA' }, {
      fetchSource: async () => ({ ok: true, data: { buffer, contentType } }),
    });
    assert.equal(out.served, 'default-unsafe');
    assert.equal(res.statusCode, 302);
    assert.match(res.headers.location, /^\/images\//);
  }
});

test('source media refuses private addresses, web pages and SVG', async () => {
  const privateRefused = await fetchFromSourceUrl('http://127.0.0.1/secret.png');
  assert.equal(privateRefused.ok, false);

  const asRes = (type, body) => ({ ok: true, status: 200, headers: { get: () => type }, arrayBuffer: async () => body });
  for (const [type, body] of [['image/svg+xml', SVG], ['text/html', HTML], ['image/png', HTML]]) {
    const out = await fetchFromSourceUrl('https://example.test/a.png', { fetchPublicImpl: async () => asRes(type, body) });
    assert.equal(out.ok, false, `${type} must be refused`);
  }
  const good = await fetchFromSourceUrl('https://example.test/a.png', { fetchPublicImpl: async () => asRes('image/png', PNG) });
  assert.equal(good.ok, true);
});

test('a site admin cannot save an asset pointing at a Drive file the project does not have', async () => {
  const mine = 'A'.repeat(20);
  const other = 'B'.repeat(20);
  const ownsFile = async (id) => id === mine;
  const args = { extractDriveId, ownsFile, scope: { projectId: 'p1' } };
  assert.match(await driveAddressRefusal({ ...args, values: [`https://drive.google.com/file/d/${other}/view`] }), /Drive file/);
  assert.match(await driveAddressRefusal({ ...args, values: ['', `/api/assets/drive-file/${other}`] }), /Drive file/);
  assert.equal(await driveAddressRefusal({ ...args, values: [`/api/assets/drive-file/${mine}`] }), '');
  assert.equal(await driveAddressRefusal({ ...args, values: ['https://example.com/a.png', undefined] }), '');
  assert.match(await driveAddressRefusal({ ...args, ownsFile: async () => { throw new Error('db'); }, values: [`/api/assets/drive-file/${mine}`] }), /Drive file/);
});

test('the site-admin Drive guard reads every name the store accepts for an asset address', async () => {
  const other = 'C'.repeat(20);
  const args = { extractDriveId, ownsFile: async () => false, scope: { projectId: 'p1' } };
  const url = `https://drive.google.com/file/d/${other}/view`;
  for (const key of ['location', 'thumbnailLocation', 'thumbnail_location', 'thumbnailUrl', 'thumbnail_url']) {
    assert.match(await driveAddressRefusal({ ...args, values: assetAddressValues({ [key]: url }) }), /Drive file/, key);
  }
  assert.equal(await driveAddressRefusal({ ...args, values: assetAddressValues({ assetName: 'x' }) }), '');
});
