'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/**
 * The calendar file (SC-930): one builder shared by the booking emails and the
 * public event page's "Add to calendar". The booking side's own tests
 * (bookingEmails.test.js) prove the move broke nothing; these prove what the
 * event page needs — all-day entries, the one-hour default, the Google and
 * Outlook links, one date of a repeating event — and that the file runs where
 * the event page runs, in a browser with no Buffer.
 */

const FILE = path.join(__dirname, '../../lib/calendarFile.js');
const cal = require(FILE);
const NOW = Date.parse('2026-11-24T12:00:00Z');

const lines = (ics) => ics.replace(/\r\n /g, '').split('\r\n');

test('there is exactly one calendar-file builder, and the booking emails use it', () => {
  const root = path.join(__dirname, '../..');
  const booking = fs.readFileSync(path.join(root, 'lib/bookingEmails.js'), 'utf8');
  assert.doesNotMatch(booking, /function (buildIcs|foldLine|icsText|icsTime)\b/, 'bookingEmails.js still defines its own copy');
  assert.equal(require('../../lib/bookingEmails.js').buildIcs, cal.buildIcs);
});

test('the file runs with no Buffer and no require — the way a browser bundle runs it', () => {
  const source = fs.readFileSync(FILE, 'utf8');
  const module = { exports: {} };
  const sandbox = { module, exports: module.exports, TextEncoder, URLSearchParams, Intl, Date };
  vm.runInNewContext(source, sandbox, { filename: 'calendarFile.js' });
  assert.equal(typeof sandbox.Buffer, 'undefined');
  const ics = module.exports.buildIcs({
    uid: 'x', startsAt: '2026-12-01T17:00:00Z', endsAt: '2026-12-01T18:00:00Z',
    summary: 'é'.repeat(80), now: NOW,
  });
  for (const line of ics.split('\r\n')) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `line over 75 bytes: ${line}`);
  }
  assert.match(ics.replace(/\r\n /g, ''), new RegExp(`SUMMARY:${'é'.repeat(80)}`), 'folding split a character');
});

test('an all-day entry is written as plain dates, end exclusive — never midnight UTC', () => {
  const ics = cal.buildIcs({ uid: 'a', allDay: true, startDate: '2026-12-05', endDate: '', summary: 'Open day', now: NOW });
  const l = lines(ics);
  assert.ok(l.includes('DTSTART;VALUE=DATE:20261205'));
  assert.ok(l.includes('DTEND;VALUE=DATE:20261206'), 'a one-day entry ends the next day');
  assert.ok(!l.some((x) => /^DTSTART:/.test(x)), 'an all-day entry carried a time');
  const two = lines(cal.buildIcs({ uid: 'a', allDay: true, startDate: '2026-12-05', endDate: '2026-12-07', summary: 'x', now: NOW }));
  assert.ok(two.includes('DTEND;VALUE=DATE:20261207'));
  assert.throws(() => cal.buildIcs({ uid: 'a', allDay: true, startDate: 'soon', summary: 'x' }));
});

test('a timed entry with no end lasts one hour', () => {
  const entry = cal.calendarEntryForEvent({
    event: { id: 'e1', slug: 'clinic', title: 'Clinic', startsAt: '2026-12-01T17:00:00.000Z', endsAt: null },
    timeZone: 'America/New_York',
  });
  assert.equal(entry.startsAt, '2026-12-01T17:00:00.000Z');
  assert.equal(entry.endsAt, '2026-12-01T18:00:00.000Z');
  assert.equal(entry.fileName, 'clinic.ics');
  const l = lines(cal.buildIcs({ ...entry, now: NOW }));
  assert.ok(l.includes('DTSTART:20261201T170000Z'));
  assert.ok(l.includes('DTEND:20261201T180000Z'));
});

test('one date of a repeating event uses THAT date and its own changed time, with a per-date UID', () => {
  const event = {
    id: 'e2', slug: 'junior-clinic', title: 'Junior clinic',
    startsAt: '2026-11-03T22:30:00.000Z', endsAt: '2026-11-04T00:00:00.000Z',
    locationName: 'Delray Tennis Center', locationAddress: '201 W Atlantic Ave',
  };
  // The focus a page builds for ?date=2026-12-08 when that day was moved to 6–7:30pm.
  const occurrence = {
    date: '2026-12-08', startsAt: '2026-12-08T23:00:00.000Z', endsAt: '2026-12-09T00:30:00.000Z',
    allDay: false, recurring: true, changed: true, cancelled: false,
  };
  const entry = cal.calendarEntryForEvent({ event, occurrence, timeZone: 'America/New_York', description: 'Bring water', pageUrl: 'https://x.test/e?event=junior-clinic&date=2026-12-08' });
  assert.equal(entry.startsAt, '2026-12-08T23:00:00.000Z');
  assert.equal(entry.endsAt, '2026-12-09T00:30:00.000Z');
  assert.equal(entry.uid, 'event-e2-2026-12-08@starcaster');
  assert.equal(entry.fileName, 'junior-clinic-2026-12-08.ics');
  assert.equal(entry.location, 'Delray Tennis Center, 201 W Atlantic Ave');
  const other = cal.calendarEntryForEvent({ event, occurrence: { ...occurrence, date: '2026-12-15' }, timeZone: 'America/New_York' });
  assert.notEqual(other.uid, entry.uid, 'two dates of a series must be two calendar entries');
  const l = lines(cal.buildIcs({ ...entry, product: 'Events', now: NOW }));
  assert.ok(l.includes('DTSTART:20261208T230000Z'));
  assert.ok(l.includes('LOCATION:Delray Tennis Center\\, 201 W Atlantic Ave'));
  assert.ok(l.includes('URL:https://x.test/e?event=junior-clinic&date=2026-12-08'));
  assert.ok(l.includes('PRODID:-//StarCaster//Events//EN'));
});

test('an all-day one-off event lands on its own date in its own zone', () => {
  // Midnight in New York is 05:00 UTC; read in UTC it would still be Dec 5,
  // but an event at 9pm New York on Dec 5 is Dec 6 in UTC — the zone decides.
  const entry = cal.calendarEntryForEvent({
    event: { id: 'e3', slug: 'fair', title: 'Fair', allDay: true, startsAt: '2026-12-06T02:00:00.000Z', endsAt: '2026-12-08T04:59:00.000Z' },
    timeZone: 'America/New_York',
  });
  assert.equal(entry.allDay, true);
  assert.equal(entry.startDate, '2026-12-05');
  assert.equal(entry.endDate, '2026-12-08', 'runs Dec 5–7, so the exclusive end is Dec 8');
  const single = cal.calendarEntryForEvent({
    event: { id: 'e4', slug: 'day', title: 'Day', allDay: true, startsAt: '2026-12-05T05:00:00.000Z', endsAt: null },
    timeZone: 'America/New_York',
  });
  assert.equal(single.startDate, '2026-12-05');
  assert.equal(single.endDate, '2026-12-06');
});

test('no start time means no entry', () => {
  assert.equal(cal.calendarEntryForEvent({ event: { id: 'x', startsAt: null } }), null);
  assert.equal(cal.calendarEntryForEvent({ event: null }), null);
});

test('the Google Calendar link carries title, UTC times, place and description', () => {
  const url = new URL(cal.googleCalendarUrl({
    summary: 'Clinic', startsAt: '2026-12-01T17:00:00.000Z', endsAt: '2026-12-01T18:30:00.000Z',
    description: 'Bring water', location: 'Court 2',
  }));
  assert.equal(url.origin + url.pathname, 'https://calendar.google.com/calendar/render');
  assert.equal(url.searchParams.get('action'), 'TEMPLATE');
  assert.equal(url.searchParams.get('text'), 'Clinic');
  assert.equal(url.searchParams.get('dates'), '20261201T170000Z/20261201T183000Z');
  assert.equal(url.searchParams.get('details'), 'Bring water');
  assert.equal(url.searchParams.get('location'), 'Court 2');
  const allDay = new URL(cal.googleCalendarUrl({ summary: 'Fair', allDay: true, startDate: '2026-12-05', endDate: '2026-12-08' }));
  assert.equal(allDay.searchParams.get('dates'), '20261205/20261208');
});

test('the Outlook link carries title, UTC times, place and description', () => {
  const url = new URL(cal.outlookCalendarUrl({
    summary: 'Clinic', startsAt: '2026-12-01T17:00:00.000Z', endsAt: '2026-12-01T18:30:00.000Z',
    description: 'Bring water', location: 'Court 2',
  }));
  assert.equal(url.origin + url.pathname, 'https://outlook.live.com/calendar/0/deeplink/compose');
  assert.equal(url.searchParams.get('subject'), 'Clinic');
  assert.equal(url.searchParams.get('startdt'), '2026-12-01T17:00:00Z');
  assert.equal(url.searchParams.get('enddt'), '2026-12-01T18:30:00Z');
  assert.equal(url.searchParams.get('body'), 'Bring water');
  assert.equal(url.searchParams.get('location'), 'Court 2');
  const allDay = new URL(cal.outlookCalendarUrl({ summary: 'Fair', allDay: true, startDate: '2026-12-05', endDate: '' }));
  assert.equal(allDay.searchParams.get('startdt'), '2026-12-05');
  assert.equal(allDay.searchParams.get('enddt'), '2026-12-06');
  assert.equal(allDay.searchParams.get('allday'), 'true');
});
