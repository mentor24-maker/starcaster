'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../../lib/diskSpaceTicket.js');

const GIB = t.GIB;
const FLOOR = 50 * GIB;
const NOW = Date.parse('2026-12-11T20:00:00Z');

test('below the floor: names free space, floor, biggest users and the waiting count; assigns Dane', () => {
  const r = t.renderDiskTicket({
    freeBytes: 42 * GIB, floorBytes: FLOOR, waiting: 3, now: NOW, node: 'mac-mini',
    thinned: 'thinned about 8.0 GB of local snapshots',
    usage: [{ label: 'Docker disk', bytes: 19 * GIB }, { label: 'Snapshots', note: '2 held' }, { label: 'Cache', bytes: null }],
  });
  assert.equal(r.verdict, 'below');
  assert.equal(r.assign, true);
  assert.match(r.body, /^# Below the floor — 42\.0 GB free, Reel Spinner needs 50\.0 GB/);
  assert.match(r.body, /Recordings waiting in Reel Spinner: 3/);
  assert.match(r.body, /Docker disk: 19\.0 GB/);
  assert.match(r.body, /Snapshots: 2 held/);
  assert.match(r.body, /Cache: could not be measured/);
  assert.match(r.body, /thinned about 8\.0 GB/);
});

test('a waiting count that could not be read is said, never "none"', () => {
  const r = t.renderDiskTicket({ freeBytes: 1 * GIB, floorBytes: FLOOR, waiting: null, now: NOW });
  assert.match(r.body, /could not be counted/);
  assert.doesNotMatch(r.body, /waiting in Reel Spinner: none/);
});

test('at or above the floor: reads OK and unassigns Dane', () => {
  const r = t.renderDiskTicket({ freeBytes: 71 * GIB, floorBytes: FLOOR, now: NOW });
  assert.equal(r.verdict, 'ok');
  assert.equal(r.assign, false);
  assert.match(r.body, /^# OK — 71\.0 GB free/);
});

test('an unreadable disk is CANNOT TELL, never OK, and leaves assignment alone', () => {
  for (const input of [{ freeBytes: null, floorBytes: FLOOR }, { freeBytes: 80 * GIB, floorBytes: null }, { freeBytes: NaN, floorBytes: FLOOR }]) {
    const r = t.renderDiskTicket({ ...input, why: 'statfs failed', now: NOW });
    assert.equal(r.verdict, 'cannot-tell');
    assert.equal(r.assign, null);
    assert.match(r.body, /CANNOT TELL/);
    assert.match(r.body, /statfs failed/);
    assert.doesNotMatch(r.body, /^# OK/);
  }
});

test('the alarm posts once, then not again within 6 hours, then again after', () => {
  const first = t.planAlarm({ verdict: 'below', state: {}, now: NOW });
  assert.equal(first.post, true);
  const state = { alarmedAt: first.next };
  assert.equal(t.planAlarm({ verdict: 'below', state, now: NOW + 5 * 3600 * 1000 }).post, false);
  assert.equal(t.planAlarm({ verdict: 'below', state, now: NOW + 6 * 3600 * 1000 + 1 }).post, true);
});

test('recovery clears the alarm so the next slide posts again; cannot-tell changes nothing', () => {
  const state = { alarmedAt: new Date(NOW).toISOString() };
  assert.deepEqual(t.planAlarm({ verdict: 'ok', state, now: NOW + 1000 }), { post: false, next: '' });
  const kept = t.planAlarm({ verdict: 'cannot-tell', state, now: NOW + 1000 });
  assert.equal(kept.post, false);
  assert.equal(kept.next, state.alarmedAt);
  assert.equal(t.planAlarm({ verdict: 'below', state: { alarmedAt: '' }, now: NOW + 1000 }).post, true);
});

test('the alarm line starts ALARM: (what the tracker texts) and carries the numbers and link', () => {
  const text = t.renderAlarm({ freeBytes: 42 * GIB, floorBytes: FLOOR, waiting: 1, ticketUrl: 'http://x/t/SC-1', node: 'mac-mini', now: NOW });
  assert.match(text.split('\n')[0], /^ALARM: /);
  assert.match(text, /42\.0 GB free, needs 50\.0 GB/);
  assert.match(text, /http:\/\/x\/t\/SC-1/);
  assert.match(text, /1 recording waiting/);
});

test('the ticket is rewritten when it changes or hourly, not on every run', () => {
  const rendered = t.renderDiskTicket({ freeBytes: 42 * GIB, floorBytes: FLOOR, now: NOW });
  const written = { writtenAt: new Date(NOW).toISOString(), fingerprint: rendered.fingerprint, assign: rendered.assign };
  assert.equal(t.ticketDue({ rendered, state: {}, now: NOW }), true);
  assert.equal(t.ticketDue({ rendered, state: written, now: NOW + 10 * 60 * 1000 }), false);
  assert.equal(t.ticketDue({ rendered, state: written, now: NOW + 61 * 60 * 1000 }), true);
  const ok = t.renderDiskTicket({ freeBytes: 80 * GIB, floorBytes: FLOOR, now: NOW });
  assert.equal(t.ticketDue({ rendered: ok, state: written, now: NOW + 1000 }), true);
});

test('the doctor line: PASS above floor+margin, WARN inside the margin, FAIL below, CANNOT TELL unreadable', () => {
  assert.equal(t.diskState({ freeBytes: 71 * GIB, floorBytes: FLOOR }), 'PASS');
  assert.equal(t.diskState({ freeBytes: 60 * GIB, floorBytes: FLOOR }), 'WARN');
  assert.equal(t.diskState({ freeBytes: 49 * GIB, floorBytes: FLOOR }), 'FAIL');
  assert.equal(t.diskState({ freeBytes: null, floorBytes: FLOOR }), 'CANNOT TELL');
});

test('a folder du could not measure is null, never 0 GB', () => {
  assert.equal(t.parseDuKb(''), null);
  assert.equal(t.parseDuKb(undefined), null);
  assert.equal(t.parseDuKb('2048\t/x\n'), 2048 * 1024);
  assert.equal(t.parseDuKb('0\t/x\n'), 0);
  assert.equal(t.measureKb('/nonexistent-path-for-disk-test-xyz'), null);
  assert.equal(t.measureKb('/nonexistent', () => ({ status: 1, stdout: '' })), null);
});
