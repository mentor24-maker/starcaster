'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

/**
 * Booking calendar, slice 3 of 6 (SC-911) — the visitor's door,
 * routes/bookingPublic.js, driven end to end.
 *
 * The REAL route, the REAL booking store and the real free-time calculator,
 * over the fake database that reads its schema from docs/SQL/booking_setup.sql
 * — so the unique index that decides a booking race is the one the SQL file
 * declares, not one this test invents. Only three things are swapped: the
 * database client, the host check (this test is not about domains;
 * publicHostBinding.test.js is), and the two CRM stores, as an in-memory CRM
 * that refuses a second contact with the same email the way the real one does.
 */

// booking_notifications.sql (SC-912) runs after it: the email and manage-link columns.
const SQL_TEXT = ['booking_setup.sql', 'booking_notifications.sql', 'booking_google_calendar.sql', 'project_connections_setup.sql']
  .map((file) => fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'SQL', file), 'utf8'))
  .join('\n');
const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');

const resolve = (p) => require.resolve(`../../${p}`);
const SWAPPED = {
  supabase: resolve('lib/supabase.js'),
  hostBinding: resolve('lib/publicSiteHostBinding.js'),
  crmConfig: resolve('lib/crmConfigStore.js'),
  crmContacts: resolve('lib/crmContactsStore.js'),
};
const RELOADED = [
  'lib/projectScope.js', 'lib/bookingStore.js', 'routes/bookingPublic.js',
  // SC-913: the Google Calendar lookup reads project_connections through the swapped client.
  'lib/projectConnectionsStore.js', 'lib/connections/verifySweep.js', 'lib/bookingGoogleSync.js',
  'lib/bookingEmails.js', 'lib/sharedRateLimit.js',
].map(resolve);

const PROJECT = 'proj_a';
const OTHER_PROJECT = 'proj_b';
const OPEN_ALL_DAY = Object.fromEntries(
  ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, [{ start: '00:00', end: '24:00' }]])
);

function fakeCrm({ configs = [{ id: 'crm_1', name: 'CRM' }] } = {}) {
  const contacts = [];
  let n = 0;
  return {
    contacts,
    config: { listConfigs: async () => configs, getLastConfigStoreError: () => '' },
    contactsStore: {
      createContact: async (input, scope) => {
        if (contacts.some((c) => c.crmConfigId === input.crmConfigId && c.email === input.email)) {
          const err = new Error('A contact with this email already exists in this CRM.');
          err.code = 'DUPLICATE_EMAIL';
          throw err;
        }
        const contact = { id: `crmct_${(n += 1)}`, projectId: scope.projectId, ...input };
        contacts.push(contact);
        return contact;
      },
      findContactByEmail: async (configId, email) =>
        contacts.find((c) => c.crmConfigId === configId && c.email === email) || null,
    },
  };
}

function setup(crmOptions, { counter = null, mail = null, alertEmails = ['team@example.com'] } = {}) {
  const db = createFakeDb(parseSchemaText(SQL_TEXT));
  const crm = fakeCrm(crmOptions);
  const saved = new Map();
  const swap = (file, exports) => {
    saved.set(file, require.cache[file]);
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
  };
  swap(SWAPPED.supabase, {
    isConfigured: () => true,
    tableConfig: () => ({ bookingCalendars: 'booking_calendars', bookings: 'bookings', projectConnections: 'project_connections' }),
    sbQuery: (req) => {
      // docs/SQL/public_submit_counts.sql's counting function, in memory (SC-1069).
      if (counter && req.table === 'rpc/count_public_submit') {
        const key = `${req.body.p_bucket}|${req.body.p_subject}`;
        counter.set(key, (counter.get(key) || 0) + 1);
        return Promise.resolve({ ok: true, status: 200, data: counter.get(key) });
      }
      return db.sbQuery(req);
    },
  });
  if (mail) {
    swap(resolve('lib/mailer.js'), { sendEmail: async (message) => { mail.push(message); return { ok: true }; } });
    swap(resolve('lib/projectSiteSettingsStore.js'), { getContactAlertEmails: async () => alertEmails });
    swap(resolve('lib/projectsStore.js'), { getPublicProjectById: async () => ({ ok: true, data: { name: 'Client' } }) });
  }
  // Every request in this file arrives on the client's own domain for PROJECT.
  swap(SWAPPED.hostBinding, {
    resolvePublicProjectForRequest: async (_req, claimed) => (
      claimed && claimed !== PROJECT
        ? { ok: false, status: 403, error: 'Project not available on this domain', code: 'PROJECT_HOST_MISMATCH' }
        : { ok: true, projectId: PROJECT }
    ),
  });
  followUps.length = 0;
  swap(resolve('lib/crmTasksStore.js'), {
    getSettings: async () => ({ ok: true, data: { bookingFollowUpDays: 1 } }),
    addAutomaticFollowUp: async (input) => { followUps.push(input); return { added: true }; },
  });
  swap(resolve('lib/crmDealsStore.js'), { dropCardForContact: async () => ({ ok: true }) });
  swap(SWAPPED.crmConfig, crm.config);
  swap(SWAPPED.crmContacts, crm.contactsStore);
  for (const p of RELOADED) delete require.cache[p];
  const route = require(resolve('routes/bookingPublic.js'));
  const store = require(resolve('lib/bookingStore.js'));
  function restore() {
    for (const [file, previous] of saved.entries()) {
      if (previous) require.cache[file] = previous;
      else delete require.cache[file];
    }
    for (const p of RELOADED) delete require.cache[p];
  }
  return { db, crm, route, store, restore };
}

const followUps = [];
let nextIp = 1;
function stampedBooking(url, body) {
  if (!url.startsWith('/api/public/booking/book') || !body || typeof body !== 'object' || '_stamp' in body) return body;
  return { ...body, _stamp: require('../../lib/formVisitStamp').makeFormVisitStamp(Date.now() - 60000) };
}

async function call(route, method, url, body) {
  const res = { statusCode: 0, body: '', headers: {} };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.writeHead = (status) => { res.statusCode = status; };
  res.end = (chunk) => { res.body = chunk || ''; };
  const req = {
    method,
    url,
    headers: { host: 'client.example.com', 'user-agent': 'test' },
    socket: { remoteAddress: `198.51.100.${nextIp++}` },
    // The booking page always sends a page-visit stamp (SC-1069); a test that
    // wants none passes `_stamp: ''`.
    ...(body === undefined ? {} : { body: stampedBooking(url, body) }),
  };
  const pathname = url.split('?')[0];
  const handled = await route.handle(req, res, pathname, method);
  let payload = null;
  try { payload = JSON.parse(res.body); } catch (_) { payload = null; }
  return { handled, status: res.statusCode, payload };
}

async function openCalendar(ctx, settings = {}) {
  const made = await ctx.store.createCalendar({
    weeklyHours: OPEN_ALL_DAY, minNoticeMinutes: 0, daysAhead: 30, meetingMinutes: 30,
    messaging: { heading: 'Book a call', intro: 'Pick a time', confirmation: 'See you soon!', confirmationEmailSubject: 'PRIVATE subject', confirmationEmailBody: 'PRIVATE body', reminderEmailSubject: '', reminderEmailBody: '' },
    ...settings,
  }, { projectId: PROJECT, userId: 'owner_1' });
  assert.equal(made.ok, true, JSON.stringify(made));
  return made.data;
}

async function firstFreeSlot(ctx, calendarId) {
  const read = await call(ctx.route, 'GET', `/api/public/booking/calendar?calendarId=${calendarId}`);
  assert.equal(read.status, 200, JSON.stringify(read.payload));
  assert.ok(read.payload.data.slots.length > 0, 'an open calendar offers times');
  return read.payload.data.slots[1];
}

const VISITOR = { name: 'Pat van Visitor', email: 'Pat@Example.com', phone: '555-0100', note: 'About the summer camp' };

test('the visitor reads the wording and free times, and nothing private', async () => {
  const ctx = setup();
  try {
    const cal = await openCalendar(ctx);
    const read = await call(ctx.route, 'GET', `/api/public/booking/calendar?calendarId=${cal.id}`);
    assert.equal(read.status, 200);
    const data = read.payload.data;
    assert.equal(data.calendar.heading, 'Book a call');
    assert.equal(data.calendar.timeZone, 'America/Denver');
    assert.equal(data.days, 31, 'today plus 30 days ahead');
    assert.ok(data.slots.length > 100);
    assert.doesNotMatch(JSON.stringify(read.payload), /PRIVATE/, 'the email wording stays with the operator');
  } finally {
    ctx.restore();
  }
});

test('with no calendar named, the project\'s first calendar is shown; with none at all, NO_CALENDAR', async () => {
  const ctx = setup();
  try {
    const none = await call(ctx.route, 'GET', '/api/public/booking/calendar');
    assert.equal(none.status, 404);
    assert.equal(none.payload.error.code, 'NO_CALENDAR');
    const cal = await openCalendar(ctx);
    const read = await call(ctx.route, 'GET', '/api/public/booking/calendar');
    assert.equal(read.status, 200);
    assert.equal(read.payload.data.calendar.id, cal.id);
  } finally {
    ctx.restore();
  }
});

test('another project\'s calendar is not reachable from this site', async () => {
  const ctx = setup();
  try {
    const theirs = await ctx.store.createCalendar({}, { projectId: OTHER_PROJECT, userId: 'u2' });
    const read = await call(ctx.route, 'GET', `/api/public/booking/calendar?calendarId=${theirs.data.id}`);
    assert.equal(read.status, 404);
    const claimed = await call(ctx.route, 'GET', `/api/public/booking/calendar?projectId=${OTHER_PROJECT}`);
    assert.equal(claimed.status, 403);
  } finally {
    ctx.restore();
  }
});

test('booking a time creates one CRM contact and one booking linked to it by id', async () => {
  const ctx = setup();
  try {
    const cal = await openCalendar(ctx);
    const slot = await firstFreeSlot(ctx, cal.id);
    const booked = await call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: slot.startsAt, ...VISITOR });
    assert.equal(booked.status, 200, JSON.stringify(booked.payload));
    assert.equal(booked.payload.data.confirmation, 'See you soon!');
    assert.equal(booked.payload.data.booking.startsAt, slot.startsAt);
    assert.equal(booked.payload.data.booking.endsAt, slot.endsAt);

    assert.equal(ctx.crm.contacts.length, 1);
    const contact = ctx.crm.contacts[0];
    assert.equal(contact.email, 'pat@example.com');
    assert.deepEqual(contact.data, { first_name: 'Pat', last_name: 'van Visitor', phone: '555-0100' });
    assert.equal(contact.projectId, PROJECT);

    const rows = ctx.db.data.get('bookings');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].crm_contact_id, contact.id, 'filed under the contact by its id');
    assert.equal(rows[0].project_id, PROJECT, 'the booking carries its tenant');
    assert.equal(rows[0].visitor_note, 'About the summer camp');

    const after = await call(ctx.route, 'GET', `/api/public/booking/calendar?calendarId=${cal.id}`);
    assert.ok(!after.payload.data.slots.some((s) => s.startsAt === slot.startsAt), 'the booked time is no longer offered');
  } finally {
    ctx.restore();
  }
});

test('a returning visitor is matched to their existing CRM contact, not added twice', async () => {
  const ctx = setup();
  try {
    const cal = await openCalendar(ctx);
    const read = await call(ctx.route, 'GET', `/api/public/booking/calendar?calendarId=${cal.id}`);
    const [a, , b] = read.payload.data.slots;
    assert.equal((await call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: a.startsAt, ...VISITOR })).status, 200);
    assert.equal((await call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: b.startsAt, ...VISITOR, email: 'pat@example.com' })).status, 200);
    assert.equal(ctx.crm.contacts.length, 1);
    const rows = ctx.db.data.get('bookings');
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => r.crm_contact_id === ctx.crm.contacts[0].id));
  } finally {
    ctx.restore();
  }
});

test('double-booking guard: two bookings for one time sent at once, exactly one wins', async () => {
  const ctx = setup();
  try {
    const cal = await openCalendar(ctx);
    const slot = await firstFreeSlot(ctx, cal.id);
    const [one, two] = await Promise.all([
      call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: slot.startsAt, ...VISITOR }),
      call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: slot.startsAt, name: 'Sam Second', email: 'sam@example.com' }),
    ]);
    const statuses = [one.status, two.status].sort();
    assert.deepEqual(statuses, [200, 409], `one wins, one is refused (got ${one.status} and ${two.status})`);
    const loser = one.status === 409 ? one : two;
    assert.equal(loser.payload.error.message, 'That time was just taken, please pick another.');

    const rows = ctx.db.data.get('bookings').filter((r) => r.starts_at && Date.parse(r.starts_at) === Date.parse(slot.startsAt));
    assert.equal(rows.length, 1, 'no second booking row exists');
    assert.equal(ctx.crm.contacts.length, 1, 'the visitor who lost the race was not added to the CRM');

    const late = await call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: slot.startsAt, name: 'Late', email: 'late@example.com' });
    assert.equal(late.status, 409, 'a booking for a time already taken is refused before it reaches the database');
    assert.equal(late.payload.error.message, 'That time was just taken, please pick another.');
  } finally {
    ctx.restore();
  }
});

test('a time the calendar never offered is refused, and nothing is written', async () => {
  const ctx = setup();
  try {
    const cal = await openCalendar(ctx, { weeklyHours: { ...OPEN_ALL_DAY, sun: [], sat: [] } });
    const slot = await firstFreeSlot(ctx, cal.id);
    const offGrid = new Date(Date.parse(slot.startsAt) + 7 * 60000).toISOString();
    const refused = await call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: offGrid, ...VISITOR });
    assert.equal(refused.status, 400);
    assert.equal(refused.payload.error.code, 'NOT_OFFERED');
    assert.equal((ctx.db.data.get('bookings') || []).length, 0);
    assert.equal(ctx.crm.contacts.length, 0);
  } finally {
    ctx.restore();
  }
});

test('missing name or bad email is refused in plain words before anything is read', async () => {
  const ctx = setup();
  try {
    const cal = await openCalendar(ctx);
    const slot = await firstFreeSlot(ctx, cal.id);
    const noName = await call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: slot.startsAt, ...VISITOR, name: ' ' });
    assert.equal(noName.payload.error.message, 'Please enter your name.');
    const badEmail = await call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: slot.startsAt, ...VISITOR, email: 'pat' });
    assert.equal(badEmail.payload.error.message, 'Please enter a valid email address.');
    assert.equal((ctx.db.data.get('bookings') || []).length, 0);
  } finally {
    ctx.restore();
  }
});

test('the honeypot answers cheerfully and writes nothing', async () => {
  const ctx = setup();
  try {
    const cal = await openCalendar(ctx);
    const slot = await firstFreeSlot(ctx, cal.id);
    const bot = await call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: slot.startsAt, ...VISITOR, _trap: 'http://spam' });
    assert.equal(bot.status, 200);
    assert.equal((ctx.db.data.get('bookings') || []).length, 0);
    assert.equal(ctx.crm.contacts.length, 0);
  } finally {
    ctx.restore();
  }
});

test('a project with no CRM still books the meeting, unlinked', async () => {
  const ctx = setup({ configs: [] });
  try {
    const cal = await openCalendar(ctx);
    const slot = await firstFreeSlot(ctx, cal.id);
    const warn = console.warn;
    const warned = [];
    console.warn = (line) => warned.push(String(line));
    let booked;
    try {
      booked = await call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: slot.startsAt, ...VISITOR });
    } finally {
      console.warn = warn;
    }
    assert.equal(booked.status, 200);
    assert.equal(ctx.db.data.get('bookings')[0].crm_contact_id, null);
    assert.match(warned.join('\n'), /no CRM contact: this project has no CRM/, 'the missing link is said, not swallowed');
  } finally {
    ctx.restore();
  }
});

test('the dispatcher runs this door ahead of the rest of /api/public', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'routes', 'index.js'), 'utf8');
  const list = src.slice(src.indexOf('const ROUTE_MODULES = ['));
  const at = (name) => list.indexOf(`\n  ${name},\n`);
  assert.ok(at('bookingPublic') > 0, 'bookingPublic is registered');
  assert.ok(at('publicSite') > 0, 'publicSite is registered');
  assert.ok(at('bookingPublic') < at('publicSite'), 'and ahead of publicSite, which 404s unknown /api/public paths');
});


// ── SC-1069: limits counted in the database, a cap per calendar, the stamp ──

/** A second server copy: its own memory, the same database. */
function freshServerCopy() {
  for (const f of ['lib/rateLimiter.js', 'lib/sharedRateLimit.js', 'lib/bookingEmails.js', 'routes/bookingPublic.js']) {
    delete require.cache[resolve(f)];
  }
  return require(resolve('routes/bookingPublic.js'));
}

async function bookFrom(route, ip, cal, slot, extra = {}) {
  const res = { statusCode: 0, body: '', headers: {}, setHeader() {}, writeHead(s) { this.statusCode = s; }, end(c) { this.body = c || ''; } };
  const req = {
    method: 'POST',
    url: '/api/public/booking/book',
    headers: { host: 'client.example.com' },
    socket: { remoteAddress: ip },
    body: { calendarId: cal.id, startsAt: slot.startsAt, ...VISITOR, email: `v${Math.random()}@example.com`, ...extra },
  };
  if (!('_stamp' in req.body)) req.body._stamp = require(resolve('lib/formVisitStamp.js')).makeFormVisitStamp(Date.now() - 60000);
  await route.handle(req, res, '/api/public/booking/book', 'POST');
  return { status: res.statusCode, payload: JSON.parse(res.body || 'null') };
}

test('SC-1069: the sixth booking from one address is refused even on a different server copy', async () => {
  const counter = new Map();
  const ctx = setup(undefined, { counter });
  try {
    const cal = await openCalendar(ctx);
    const read = await call(ctx.route, 'GET', `/api/public/booking/calendar?calendarId=${cal.id}`);
    const slots = read.payload.data.slots;
    // Three bookings on copy one, two on copy two: five in all, none refused.
    for (let i = 0; i < 3; i += 1) assert.equal((await bookFrom(ctx.route, '203.0.113.9', cal, slots[i + 1])).status, 200);
    const copyTwo = freshServerCopy();
    for (let i = 3; i < 5; i += 1) assert.equal((await bookFrom(copyTwo, '203.0.113.9', cal, slots[i + 1])).status, 200);
    // The sixth lands on a copy whose own memory has seen only two.
    const sixth = await bookFrom(freshServerCopy(), '203.0.113.9', cal, slots[7]);
    assert.equal(sixth.status, 429, JSON.stringify(sixth.payload));
    assert.equal((ctx.db.data.get('bookings') || []).length, 5, 'the refused one wrote nothing');
  } finally {
    ctx.restore();
  }
});

test('SC-1069: the per-calendar cap refuses polite, whatever the address, and tells the staff once', async () => {
  const counter = new Map();
  const mail = [];
  const ctx = setup(undefined, { counter, mail });
  try {
    const cal = await openCalendar(ctx);
    const read = await call(ctx.route, 'GET', `/api/public/booking/calendar?calendarId=${cal.id}`);
    const slots = read.payload.data.slots;
    for (let i = 0; i < 20; i += 1) {
      assert.equal((await bookFrom(ctx.route, `198.51.100.${i + 100}`, cal, slots[i + 1])).status, 200, `booking ${i + 1}`);
    }
    const mailBefore = mail.length;
    const over = await bookFrom(ctx.route, '198.51.100.200', cal, slots[22]);
    assert.equal(over.status, 429);
    assert.equal(over.payload.error.code, 'CALENDAR_BUSY');
    await bookFrom(ctx.route, '198.51.100.201', cal, slots[23]);
    assert.equal((ctx.db.data.get('bookings') || []).length, 20);
    const alerts = mail.slice(mailBefore).filter((m) => /very large number of bookings/.test(m.subject));
    assert.equal(alerts.length, 1, 'the staff are told once, not once per refused visitor');
    assert.deepEqual(alerts[0].to, ['team@example.com']);
  } finally {
    ctx.restore();
  }
});

test('SC-1069: refused attempts do not use up the per-calendar cap', async () => {
  const counter = new Map();
  const mail = [];
  const ctx = setup(undefined, { counter, mail });
  try {
    const cal = await openCalendar(ctx);
    const slot = await firstFreeSlot(ctx, cal.id);
    // 20 requests for a time the calendar never offers, each from its own address.
    for (let i = 0; i < 20; i += 1) {
      const junk = await bookFrom(ctx.route, `192.0.2.${i + 10}`, cal, { startsAt: '2001-01-01T03:17:00.000Z' });
      assert.equal(junk.status, 400, JSON.stringify(junk.payload));
    }
    const real = await bookFrom(ctx.route, '192.0.2.200', cal, slot);
    assert.equal(real.status, 200, JSON.stringify(real.payload));
    assert.equal(mail.filter((m) => /very large number of bookings/.test(m.subject)).length, 0, 'no calendar-full email');
  } finally {
    ctx.restore();
  }
});

test('SC-1069: a booking with no, forged or too-fresh page-visit stamp is refused and writes nothing', async () => {
  const ctx = setup();
  try {
    const cal = await openCalendar(ctx);
    const slot = await firstFreeSlot(ctx, cal.id);
    const { makeFormVisitStamp } = require(resolve('lib/formVisitStamp.js'));
    const none = await bookFrom(ctx.route, '203.0.113.50', cal, slot, { _stamp: '' });
    assert.equal(none.status, 400);
    assert.equal(none.payload.error.code, 'STAMP_REQUIRED');
    assert.equal((await bookFrom(ctx.route, '203.0.113.51', cal, slot, { _stamp: '123.forged' })).status, 400);
    assert.equal((await bookFrom(ctx.route, '203.0.113.52', cal, slot, { _stamp: makeFormVisitStamp(Date.now()) })).status, 400);
    const old = await bookFrom(ctx.route, '203.0.113.53', cal, slot, { _stamp: makeFormVisitStamp(Date.now() - 7 * 60 * 60 * 1000) });
    assert.equal(old.payload.error.code, 'STAMP_EXPIRED');
    assert.equal((ctx.db.data.get('bookings') || []).length, 0);
    assert.equal(ctx.crm.contacts.length, 0);
  } finally {
    ctx.restore();
  }
});

test('SC-1142: the booking follow-up is counted in the BOOKED calendar\'s time zone', async () => {
  const ctx = setup();
  try {
    const cal = await openCalendar(ctx, { timeZone: 'Pacific/Auckland' });
    const slot = await firstFreeSlot(ctx, cal.id);
    const booked = await call(ctx.route, 'POST', '/api/public/booking/book', { calendarId: cal.id, startsAt: slot.startsAt, ...VISITOR });
    assert.equal(booked.status, 200, JSON.stringify(booked.payload));
    assert.equal(followUps.length, 1, 'one automatic follow-up was asked for');
    assert.equal(followUps[0].timeZone, 'Pacific/Auckland');
    assert.equal(followUps[0].from, slot.startsAt);
  } finally {
    ctx.restore();
  }
});
