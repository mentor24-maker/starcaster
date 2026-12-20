'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { restorePagesFromSnapshot } = require('../../lib/pageSnapshotRestore');

const pages = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Page ${i}` }));

test('every page failing is an error, naming the reason', async () => {
  const out = await restorePagesFromSnapshot(pages(3), async () => ({ ok: false, status: 503, error: 'disk is full' }));
  assert.equal(out.ok, false);
  assert.equal(out.status, 503);
  assert.equal(out.failed, 3);
  assert.equal(out.restored, 0);
  assert.match(out.message, /disk is full/);
  assert.equal(out.results.length, 3);
});

test('a database refusal with no status answers 502', async () => {
  const out = await restorePagesFromSnapshot(pages(2), async () => ({ ok: false, error: 'nope' }));
  assert.equal(out.status, 502);
});

test('some pages failing is still ok, with each reason', async () => {
  const out = await restorePagesFromSnapshot(pages(3), async (id) => (id === 'p0' ? { ok: true } : { ok: false, status: 500, error: `bad ${id}` }));
  assert.equal(out.ok, true);
  assert.equal(out.restored, 1);
  assert.equal(out.failed, 2);
  assert.deepEqual(out.results.filter((r) => !r.ok).map((r) => r.error), ['bad p1', 'bad p2']);
});

test('writes at most the limit at once, and writes every page', async () => {
  let inFlight = 0;
  let peak = 0;
  const written = new Set();
  const out = await restorePagesFromSnapshot(pages(20), async (id) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    written.add(id);
    return { ok: true };
  }, { limit: 5 });
  assert.ok(peak <= 5, `peak was ${peak}`);
  assert.ok(peak > 1, 'should still overlap some writes');
  assert.equal(written.size, 20);
  assert.equal(out.restored, 20);
});

test('an empty archive is ok and says it was empty', async () => {
  const out = await restorePagesFromSnapshot([], async () => ({ ok: true }));
  assert.equal(out.ok, true);
  assert.equal(out.restored, 0);
  assert.equal(out.failed, 0);
  assert.match(out.message, /empty/);
});

test('a throwing write counts as a failed page, not a crash', async () => {
  const out = await restorePagesFromSnapshot(pages(1), async () => { throw new Error('boom'); });
  assert.equal(out.ok, false);
  assert.match(out.message, /boom/);
});
