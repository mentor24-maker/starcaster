'use strict';

/** SC-1155: what happened to an email the CRM sent — delivered, bounced, and the warning that follows the address. */

const test = require('node:test');
const assert = require('node:assert/strict');
const supabase = require('../../lib/supabase');
const events = require('../../lib/crmEmailEvents');
const inbound = require('../../lib/resendInbound');
const email = require('../../lib/crmContactEmail');
const { eventsFromEmailResults, loadTimeline } = require('../../lib/crmContactTimeline');

const scope = { projectId: 'p1', userId: 'u1', userEmail: 'staff@site.test' };
const SECRET = `whsec_${Buffer.from('a-test-signing-secret-of-some-length').toString('base64')}`;

/** A tiny stand-in for the database: eq / is.null / or(not.is.null) filters, insert and patch. */
function fakeDb({ missing = false, broken = false, noOpenColumns = false } = {}) {
  const rows = [];
  const writes = [];
  const origQuery = supabase.sbQuery;
  const origConfigured = supabase.isConfigured;
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', table, query = '', body }) => {
    if (table !== 'crm_contact_emails') return { ok: true, status: 200, data: [] };
    if (missing) return { ok: false, status: 404, error: 'Could not find the table', raw: { code: 'PGRST205' } };
    if (broken) return { ok: false, status: 503, error: 'schema cache hiccup', raw: { code: 'PGRST002' } };
    const params = new URLSearchParams(query);
    const match = (r) => {
      for (const [k, v] of params) {
        if (['select', 'order', 'limit'].includes(k)) continue;
        if (k === 'or') { if (!/not\.is\.null/.test(v) || !v.replace(/[()]/g, '').split(',').some((c) => r[c.split('.')[0]])) return false; continue; }
        if (v === 'is.null') { if (r[k]) return false; continue; }
        if (v.startsWith('eq.') && String(r[k]) !== v.slice(3)) return false;
      }
      return true;
    };
    if (method === 'POST') { writes.push({ method, body }); rows.push(...body.map((b) => ({ ...(noOpenColumns ? {} : { first_opened_at: null, open_count: 0, open_event_ids: [] }), ...b }))); return { ok: true, status: 201, data: body }; }
    if (method === 'PATCH') {
      const hit = rows.filter(match);
      writes.push({ method, body, count: hit.length });
      hit.forEach((r) => Object.assign(r, body));
      return { ok: true, status: 200, data: hit.map((r) => ({ ...r })) };
    }
    return { ok: true, status: 200, data: rows.filter(match).map((r) => ({ ...r })) };
  };
  return { rows, writes, restore() { supabase.sbQuery = origQuery; supabase.isConfigured = origConfigured; } };
}

async function sentRow(db, over = {}) {
  const r = await events.recordSent({ contactId: 'c1', email: 'Maria@Example.com', subject: 'Hello', resendEmailId: 're_1', ...over }, scope);
  assert.equal(r.ok, true, r.error);
  return r;
}

test('a sent email is saved with Resend\'s id and BOTH tenant columns, and read back', async () => {
  const db = fakeDb();
  try {
    await sentRow(db);
    assert.equal(db.rows.length, 1);
    assert.equal(db.rows[0].resend_email_id, 're_1');
    assert.equal(db.rows[0].project_id, 'p1');
    assert.equal(db.rows[0].owner_user_id, 'u1');
    assert.equal(db.rows[0].email, 'maria@example.com');
  } finally { db.restore(); }
});

test('an email with no Resend id is not tracked, and says why', async () => {
  const db = fakeDb();
  try {
    const r = await events.recordSent({ contactId: 'c1', email: 'a@b.co', subject: 's', resendEmailId: '' }, scope);
    assert.equal(r.ok, false);
    assert.match(r.error, /did not give an id/);
    assert.equal(db.rows.length, 0);
  } finally { db.restore(); }
});

test('a delivered event stamps the delivered time on the matching row', async () => {
  const db = fakeDb();
  try {
    await sentRow(db);
    const r = await events.applyEvent({ type: 'email.delivered', created_at: '2026-12-23T10:00:00Z', data: { email_id: 're_1' } });
    assert.equal(r.data.outcome, 'delivered');
    assert.equal(db.rows[0].delivered_at, '2026-12-23T10:00:00.000Z');
    assert.equal(db.rows[0].bounced_at, undefined);
  } finally { db.restore(); }
});

test('a bounced event stamps the bounce time and a reason in plain words', async () => {
  const db = fakeDb();
  try {
    await sentRow(db);
    const r = await events.applyEvent({ type: 'email.bounced', created_at: '2026-12-23T10:00:00Z', data: { email_id: 're_1', bounce: { type: 'Permanent', message: '550 no such user' } } });
    assert.equal(r.data.outcome, 'bounced');
    assert.equal(db.rows[0].bounced_at, '2026-12-23T10:00:00.000Z');
    assert.match(db.rows[0].bounce_reason, /does not exist/);
    assert.match(db.rows[0].bounce_reason, /550 no such user/);
  } finally { db.restore(); }
});

test('an event for an email the CRM did not send answers ok and writes nothing', async () => {
  const db = fakeDb();
  try {
    await sentRow(db);
    const before = db.writes.length;
    const r = await events.applyEvent({ type: 'email.delivered', data: { email_id: 're_someone_elses' } });
    assert.equal(r.ok, true);
    assert.equal(r.data.outcome, 'ignored');
    assert.equal(db.writes.length, before);
  } finally { db.restore(); }
});

test('the same event twice leaves the row as the first one left it', async () => {
  const db = fakeDb();
  try {
    await sentRow(db);
    await events.applyEvent({ type: 'email.delivered', created_at: '2026-12-23T10:00:00Z', data: { email_id: 're_1' } });
    const again = await events.applyEvent({ type: 'email.delivered', created_at: '2026-12-23T11:30:00Z', data: { email_id: 're_1' } });
    assert.equal(again.data.outcome, 'duplicate');
    assert.equal(db.rows[0].delivered_at, '2026-12-23T10:00:00.000Z');
    await events.applyEvent({ type: 'email.bounced', created_at: '2026-12-23T12:00:00Z', data: { email_id: 're_1', bounce: { type: 'Permanent' } } });
    const reason = db.rows[0].bounce_reason;
    await events.applyEvent({ type: 'email.bounced', created_at: '2026-12-23T13:00:00Z', data: { email_id: 're_1', bounce: { type: 'Transient', message: 'later' } } });
    assert.equal(db.rows[0].bounced_at, '2026-12-23T12:00:00.000Z');
    assert.equal(db.rows[0].bounce_reason, reason);
  } finally { db.restore(); }
});

test('with no table the event is answered ok (nothing could have been recorded); a database hiccup is NOT ok, so Resend retries', async () => {
  let db = fakeDb({ missing: true });
  try {
    const r = await events.applyEvent({ type: 'email.delivered', data: { email_id: 're_1' } });
    assert.equal(r.ok, true);
    assert.equal(r.data.outcome, 'ignored');
  } finally { db.restore(); }
  db = fakeDb({ broken: true });
  try {
    const r = await events.applyEvent({ type: 'email.delivered', data: { email_id: 're_1' } });
    assert.equal(r.ok, false);
    assert.equal(r.status, 503);
  } finally { db.restore(); }
});

test('the bounce warning follows the ADDRESS, and a later delivered email clears it', async () => {
  const db = fakeDb();
  try {
    await sentRow(db, { contactId: 'old-contact', resendEmailId: 're_1' });
    await events.applyEvent({ type: 'email.bounced', created_at: '2026-12-20T10:00:00Z', data: { email_id: 're_1', bounce: { type: 'Permanent' } } });
    // Contact deleted and re-added under a new id: the address still carries the mark.
    let b = await events.getBounce('MARIA@example.com', scope);
    assert.equal(b.ok, true);
    assert.equal(b.data.email, 'maria@example.com');
    assert.equal(b.data.at, '2026-12-20T10:00:00.000Z');
    assert.match(b.data.reason, /does not exist/);
    // Another project does not see it.
    assert.equal((await events.getBounce('maria@example.com', { projectId: 'p2' })).data, null);
    // A later delivered email to the same address clears it.
    await sentRow(db, { contactId: 'new-contact', resendEmailId: 're_2' });
    await events.applyEvent({ type: 'email.delivered', created_at: '2026-12-22T10:00:00Z', data: { email_id: 're_2' } });
    b = await events.getBounce('maria@example.com', scope);
    assert.equal(b.data, null);
  } finally { db.restore(); }
});

test('a bounce record that cannot be read is an error, never "no bounce"', async () => {
  const db = fakeDb({ broken: true });
  try {
    const b = await events.getBounce('maria@example.com', scope);
    assert.equal(b.ok, false);
    assert.notEqual(b.notSetUp, true);
  } finally { db.restore(); }
});

test('the timeline shows "Email delivered" and "Email bounced" with the subject, the bounce with its reason', () => {
  const ev = eventsFromEmailResults([
    { id: 'm1', subject: 'Hello', deliveredAt: '2026-12-23T10:00:00Z', bouncedAt: '', bounceReason: '' },
    { id: 'm2', subject: 'Again', deliveredAt: '', bouncedAt: '2026-12-23T11:00:00Z', bounceReason: 'The address does not exist or does not accept email.' },
  ]);
  assert.equal(ev.find((e) => e.id === 'email-delivered:m1').title, 'Email delivered');
  assert.match(ev.find((e) => e.id === 'email-delivered:m1').detail, /Hello/);
  const bounced = ev.find((e) => e.id === 'email-bounced:m2');
  assert.equal(bounced.title, 'Email bounced');
  assert.match(bounced.detail, /Again/);
  assert.match(bounced.detail, /does not exist/);
});

test('loadTimeline names the delivery source, carries the bounce, and skips a site with no table', async () => {
  const db = fakeDb();
  // The other sources are not under test: answer them empty so only the delivery source is read.
  const empty = async () => ({ ok: true, data: [] });
  const patches = [
    [require('../../lib/crmFormSubmissionsStore'), 'listSubmissionsForContact'],
    [require('../../lib/bookingStore'), 'listBookingsForContact'],
    [require('../../lib/crmContactNotesStore'), 'listNotesForContact'],
    [require('../../lib/crmDealsStore'), 'listMovesForContact'],
    [require('../../lib/crmTasksStore'), 'listTasksForContact'],
    [email, 'getUnsubscribe', async () => ({ ok: true, data: null })],
  ].map(([obj, key, fn]) => { const orig = obj[key]; obj[key] = fn || empty; return () => { obj[key] = orig; }; });
  const stubs = {
    './crmFormSubmissionsStore': { listSubmissionsForContact: async () => ({ ok: true, data: [] }) },
  };
  void stubs;
  try {
    await sentRow(db);
    await events.applyEvent({ type: 'email.bounced', created_at: '2026-12-23T10:00:00Z', data: { email_id: 're_1', bounce: { type: 'Permanent' } } });
    const t = await loadTimeline({ id: 'c1', email: 'maria@example.com', createdAt: '2026-12-01T00:00:00Z' }, scope);
    const src = t.sources.find((s) => s.key === 'delivery');
    assert.equal(src.ok, true);
    assert.ok(t.events.some((e) => e.title === 'Email bounced'));
    assert.equal(t.bounce.email, 'maria@example.com');
    assert.equal(t.bounceChecked, true);
  } finally { db.restore(); }
  const missing = fakeDb({ missing: true });
  try {
    const t = await loadTimeline({ id: 'c1', email: 'maria@example.com', createdAt: '2026-12-01T00:00:00Z' }, scope);
    assert.equal(t.sources.find((s) => s.key === 'delivery').skipped, true);
    assert.equal(t.bounce, null);
    assert.equal(t.bounceChecked, true);
  } finally { missing.restore(); }
  const broken = fakeDb({ broken: true });
  try {
    const t = await loadTimeline({ id: 'c1', email: 'maria@example.com', createdAt: '2026-12-01T00:00:00Z' }, scope);
    assert.equal(t.bounceChecked, false);
    assert.equal(t.sources.find((s) => s.key === 'delivery').ok, false);
  } finally { broken.restore(); patches.forEach((undo) => undo()); }
});

// ── Opens (SC-1162) ─────────────────────────────────────────────────────────

const opened = (at, id = 're_1') => ({ type: 'email.opened', created_at: at, data: { email_id: id } });

test('an open stamps the first-open time and counts; a second, different open counts and keeps the first time', async () => {
  const db = fakeDb();
  try {
    await sentRow(db);
    assert.equal((await events.applyEvent(opened('2026-12-23T10:00:00Z'), { deliveryId: 'msg_1' })).data.outcome, 'opened');
    assert.equal((await events.applyEvent(opened('2026-12-23T12:00:00Z'), { deliveryId: 'msg_2' })).data.outcome, 'opened');
    assert.equal(db.rows[0].open_count, 2);
    assert.equal(db.rows[0].first_opened_at, '2026-12-23T10:00:00.000Z');
  } finally { db.restore(); }
});

test('the same delivery sent twice counts once', async () => {
  const db = fakeDb();
  try {
    await sentRow(db);
    await events.applyEvent(opened('2026-12-23T10:00:00Z'), { deliveryId: 'msg_1' });
    const again = await events.applyEvent(opened('2026-12-23T10:00:00Z'), { deliveryId: 'msg_1' });
    assert.equal(again.data.outcome, 'duplicate');
    assert.equal(db.rows[0].open_count, 1);
  } finally { db.restore(); }
});

test('an open for an email the CRM did not send is answered ok and changes nothing', async () => {
  const db = fakeDb();
  try {
    await sentRow(db);
    const before = db.writes.length;
    const r = await events.applyEvent(opened('2026-12-23T10:00:00Z', 're_booking'), { deliveryId: 'msg_1' });
    assert.equal(r.ok, true);
    assert.equal(r.data.outcome, 'ignored');
    assert.equal(db.writes.length, before);
  } finally { db.restore(); }
});

test('with the open columns missing an open is answered ok and nothing is written', async () => {
  const db = fakeDb({ noOpenColumns: true });
  try {
    await sentRow(db);
    const before = db.writes.length;
    const r = await events.applyEvent(opened('2026-12-23T10:00:00Z'), { deliveryId: 'msg_1' });
    assert.equal(r.ok, true);
    assert.equal(r.data.outcome, 'ignored');
    assert.equal(db.writes.length, before);
  } finally { db.restore(); }
});

test('the timeline shows "Email opened" with subject, count and the hint; an unopened email shows no such line; missing columns still show delivered', () => {
  const ev = eventsFromEmailResults([
    { id: 'm1', subject: 'Hello', deliveredAt: '2026-12-23T10:00:00Z', firstOpenedAt: '2026-12-23T11:00:00Z', openCount: 3, bouncedAt: '', bounceReason: '' },
    { id: 'm2', subject: 'Other', deliveredAt: '2026-12-23T10:00:00Z', bouncedAt: '', bounceReason: '' },
  ]);
  const o = ev.find((e) => e.id === 'email-opened:m1');
  assert.equal(o.title, 'Email opened');
  assert.match(o.detail, /Hello/);
  assert.match(o.detail, /3 times/);
  assert.match(o.detail, /hint, not proof/);
  assert.equal(ev.some((e) => e.id === 'email-opened:m2'), false);
  assert.ok(ev.some((e) => e.id === 'email-delivered:m2'));
});

test('webhook: a signed open is counted once even when Resend sends the delivery twice', async () => {
  const db = fakeDb();
  try {
    await sentRow(db);
    const ev = { type: 'email.opened', created_at: '2026-12-23T10:00:00Z', data: { email_id: 're_1' } };
    assert.equal((await post(ev, { id: 'msg_o1' })).payload.data.outcome, 'opened');
    assert.equal((await post(ev, { id: 'msg_o1' })).payload.data.outcome, 'duplicate');
    assert.equal(db.rows[0].open_count, 1);
  } finally { db.restore(); }
});

// ── Through the webhook ─────────────────────────────────────────────────────

const TS = Math.floor(Date.now() / 1000);
function post(event, { secret = SECRET, id = 'msg_a' } = {}) {
  const raw = JSON.stringify(event);
  return inbound.handleInbound({ headers: inbound.signForTest({ secret, id, timestamp: TS, body: raw }), rawBody: raw, rawExact: true }, { secret: SECRET, now: Date.now() });
}

test('webhook: a signed delivered event reaches the row; unsigned or wrongly signed is a 401', async () => {
  const db = fakeDb();
  try {
    await sentRow(db);
    const bad = await post({ type: 'email.delivered', data: { email_id: 're_1' } }, { secret: `whsec_${Buffer.from('another-secret-entirely-different').toString('base64')}` });
    assert.equal(bad.status, 401);
    assert.equal(bad.payload.error.code, 'BAD_SIGNATURE');
    const none = await inbound.handleInbound({ headers: {}, rawBody: '{}', rawExact: true }, { secret: SECRET });
    assert.equal(none.status, 401);
    assert.equal(db.rows[0].delivered_at, undefined);

    const ok = await post({ type: 'email.delivered', created_at: '2026-12-23T10:00:00Z', data: { email_id: 're_1' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.payload.data.outcome, 'delivered');
    assert.equal(db.rows[0].delivered_at, '2026-12-23T10:00:00.000Z');

    const stranger = await post({ type: 'email.bounced', data: { email_id: 're_booking' } }, { id: 'msg_b' });
    assert.equal(stranger.status, 200);
    assert.equal(stranger.payload.data.outcome, 'ignored');
  } finally { db.restore(); }
});

test('webhook: a database that cannot be asked answers non-200 so Resend retries', async () => {
  const db = fakeDb({ broken: true });
  try {
    const r = await post({ type: 'email.delivered', data: { email_id: 're_1' } });
    assert.equal(r.status, 503);
  } finally { db.restore(); }
});

// ── Sending ─────────────────────────────────────────────────────────────────

const contact = { id: 'c1', email: 'Maria@Example.com', data: {} };
const sendDeps = (over = {}) => ({
  isUnsubscribed: async () => ({ ok: true, data: false }),
  sendEmail: async () => ({ ok: true, data: { id: 're_9' } }),
  addNote: async () => ({ ok: true }),
  ...over,
});

test('send: the row is saved with the id Resend gave, and the result says it was tracked', async () => {
  const db = fakeDb();
  try {
    const r = await email.sendContactEmail({ contact, subject: 'Hello', body: 'Body', scope, origin: 'https://a.test' }, sendDeps());
    assert.deepEqual(r.data, { logged: true, tracked: true });
    assert.equal(db.rows[0].resend_email_id, 're_9');
    assert.equal(db.rows[0].crm_contact_id, 'c1');
    assert.equal(db.rows[0].subject, 'Hello');
  } finally { db.restore(); }
});

test('send: with the table missing the email still goes and the result says the delivery record was not kept', async () => {
  const db = fakeDb({ missing: true });
  try {
    const r = await email.sendContactEmail({ contact, subject: 'Hello', body: 'Body', scope, origin: 'https://a.test' }, sendDeps());
    assert.equal(r.ok, true);
    assert.equal(r.data.tracked, false);
    assert.match(r.data.trackError, /not set up/);
    assert.equal(r.data.logged, true);
  } finally { db.restore(); }
});

test('send: a send whose id was missing from Resend\'s answer is not reported as tracked', async () => {
  const db = fakeDb();
  try {
    const r = await email.sendContactEmail({ contact, subject: 'Hello', body: 'Body', scope, origin: 'https://a.test' }, sendDeps({ sendEmail: async () => ({ ok: true, data: null }) }));
    assert.equal(r.ok, true);
    assert.equal(r.data.tracked, false);
  } finally { db.restore(); }
});
