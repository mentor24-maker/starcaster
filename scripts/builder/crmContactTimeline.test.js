'use strict';

/** SC-1140: the contact timeline merges every source newest first and explains an empty one. */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildTimeline, eventsFromSubmissions, eventsFromBookings, eventsFromNotes,
} = require('../../lib/crmContactTimeline');
const { addNote } = require('../../lib/crmContactNotesStore');

const OK = [{ key: 'forms', label: 'Form submissions', ok: true }];

test('merges every source, newest first', () => {
  const events = [
    ...eventsFromSubmissions([{ id: 's1', crmFormId: 'f1', createdAt: '2026-12-01T10:00:00Z', data: { message: 'Hi' }, pageUrl: 'https://x.test/contact' }], { f1: 'Contact us' }),
    ...eventsFromBookings([{ id: 'b1', createdAt: '2026-12-03T10:00:00Z', startsAt: '2026-12-10T15:00:00Z', status: 'confirmed', notifiedAt: '2026-12-03T10:00:05Z', notifyStatus: 'sent' }]),
    ...eventsFromNotes([{ id: 'n1', kind: 'call', body: 'Left a voicemail', occurredAt: '2026-12-02T09:00:00Z', createdBy: 'a@b.c' }]),
  ];
  const t = buildTimeline({ contact: {}, sources: OK, events });
  assert.deepEqual(t.events.map((e) => e.id), ['booking-email:b1', 'booking:b1', 'note:n1', 'form:s1']);
  assert.equal(t.emptyReason, '');
  assert.match(t.events[3].title, /Contact us/);
});

test('an empty timeline says why, with the date and source', () => {
  const t = buildTimeline({ contact: { createdAt: '2026-11-02T00:00:00Z', source: 'import' }, sources: OK, events: [] });
  assert.match(t.emptyReason, /No activity yet: this contact was added on 2026-11-02 \(source: import\)/);
});

test('an unreadable source is named, never read as empty', () => {
  const t = buildTimeline({ contact: {}, sources: [{ key: 'bookings', label: 'Bookings', ok: false, error: 'boom' }], events: [] });
  assert.match(t.emptyReason, /Bookings could not be read/);
  assert.doesNotMatch(t.emptyReason, /No activity yet/);
});

test('a skipped source is not reported as unreadable', () => {
  const t = buildTimeline({ contact: {}, sources: [{ key: 'activity', label: 'Activity list', ok: false, skipped: true }], events: [] });
  assert.match(t.emptyReason, /No activity yet/);
});

test('a cancelled booking adds its own entry and a failed email shows why', () => {
  const ev = eventsFromBookings([{ id: 'b2', createdAt: '2026-12-01T00:00:00Z', cancelledAt: '2026-12-02T00:00:00Z', notifiedAt: '2026-12-01T00:00:01Z', notifyStatus: 'failed', notifyError: 'mailbox full' }]);
  assert.ok(ev.some((e) => e.id === 'booking-cancelled:b2'));
  assert.equal(ev.find((e) => e.id === 'booking-email:b2').detail, 'mailbox full');
});

test('addNote refuses an empty body and an unknown kind before touching the database', async () => {
  const scope = { projectId: 'p1', userId: 'u1' };
  assert.equal((await addNote('c1', { body: '  ' }, scope)).status, 400);
  assert.equal((await addNote('c1', { body: 'x', kind: 'sms' }, scope)).status, 400);
  assert.equal((await addNote('c1', { body: 'x' }, {})).status, 400);
});

test('a booking line carries a time for the client to format, never a raw timestamp in its title', () => {
  const ev = eventsFromBookings([{ id: 'b3', createdAt: '2026-12-01T00:00:00Z', startsAt: '2026-12-10T20:00:00.000Z' }]);
  assert.equal(ev[0].title, 'Booked a meeting');
  assert.equal(ev[0].startsAt, '2026-12-10T20:00:00.000Z');
});

test('after a move, the original Booked and Cancelled lines do not print the NEW time', () => {
  const ev = eventsFromBookings([{ id: 'b4', createdAt: '2026-12-01T00:00:00Z', startsAt: '2026-12-12T20:00:00.000Z', rescheduledAt: '2026-12-02T00:00:00Z', cancelledAt: '2026-12-03T00:00:00Z' }]);
  assert.equal(ev.find((e) => e.id === 'booking:b4').startsAt, undefined);
  assert.equal(ev.find((e) => e.id === 'booking-cancelled:b4').startsAt, undefined);
  assert.equal(ev.find((e) => e.id === 'booking-moved:b4').startsAt, '2026-12-12T20:00:00.000Z');
});

test('a form whose name could not be read is not called deleted', () => {
  const ev = eventsFromSubmissions([{ id: 's2', crmFormId: 'f9', createdAt: '2026-12-01T00:00:00Z', data: {} }], { f9: null });
  assert.match(ev[0].title, /could not be read/);
  assert.doesNotMatch(ev[0].title, /no longer exists/);
});

test('a missing notes table is said plainly, not as a read failure', () => {
  const t = buildTimeline({
    contact: { createdAt: '2026-11-02T00:00:00Z' },
    sources: [{ key: 'notes', label: 'Notes', ok: false, notSetUp: true, error: 'Hand-typed history is not set up on this site yet' }],
    events: [],
  });
  assert.match(t.emptyReason, /not set up on this site yet/);
  assert.doesNotMatch(t.emptyReason, /could not be read/);
});

test('a confirmed missing table reads as not set up; a schema-cache hiccup does not', async () => {
  const supabase = require('../../lib/supabase');
  const store = require('../../lib/crmContactNotesStore');
  const origQuery = supabase.sbQuery;
  const origConfigured = supabase.isConfigured;
  const scope = { projectId: 'p1', userId: 'u1', userEmail: 'a@b.c' };
  try {
    supabase.isConfigured = () => true;
    // The store destructured at require time; reload it with the stubs in place.
    delete require.cache[require.resolve('../../lib/crmContactNotesStore')];
    const answer = (res) => { supabase.sbQuery = async () => res; return require('../../lib/crmContactNotesStore'); };

    let s = answer({ ok: false, status: 404, error: 'Could not find the table', raw: { code: 'PGRST205' } });
    let r = await s.listNotesForContact('c1', scope);
    assert.equal(r.notSetUp, true);
    assert.equal(r.error, store.NOT_SET_UP);

    delete require.cache[require.resolve('../../lib/crmContactNotesStore')];
    s = answer({ ok: false, status: 503, error: 'Could not query the database for the schema cache', raw: { code: 'PGRST002' } });
    r = await s.listNotesForContact('c1', scope);
    assert.notEqual(r.notSetUp, true);
    assert.doesNotMatch(r.error, /not set up/);
    r = await s.addNote('c1', { body: 'hi' }, scope);
    assert.notEqual(r.notSetUp, true);
    assert.doesNotMatch(r.error, /not set up/);

    delete require.cache[require.resolve('../../lib/crmContactNotesStore')];
    s = answer({ ok: false, status: 400, error: 'column "kind" of relation "crm_contact_notes" does not exist', raw: {} });
    r = await s.listNotesForContact('c1', scope);
    assert.notEqual(r.notSetUp, true);
  } finally {
    supabase.sbQuery = origQuery;
    supabase.isConfigured = origConfigured;
    delete require.cache[require.resolve('../../lib/crmContactNotesStore')];
  }
});
