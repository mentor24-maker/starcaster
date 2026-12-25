'use strict';

/** SC-1143: emailing a CRM contact — unsubscribe rules, the send, the log, the public page. */

const test = require('node:test');
const assert = require('node:assert/strict');
const email = require('../../lib/crmContactEmail');

const scope = { projectId: 'p1', userId: 'u1', userEmail: 'staff@site.test' };
const contact = { id: 'c1', email: 'Maria@Example.com', data: { first_name: 'Maria' } };

function installFakeDb({ missing = false, broken = false } = {}) {
  const supabase = require('../../lib/supabase');
  const rows = [];
  const seen = [];
  const origQuery = supabase.sbQuery;
  const origConfigured = supabase.isConfigured;
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', table, query = '', body, headers = {} }) => {
    seen.push({ method, table, query, headers });
    if (missing) return { ok: false, status: 404, error: 'Could not find the table', raw: { code: 'PGRST205' } };
    if (broken) return { ok: false, status: 503, error: 'schema cache hiccup', raw: { code: 'PGRST002' } };
    if (method === 'GET') {
      const params = new URLSearchParams(query);
      const hit = rows.filter((r) => ['project_id', 'email'].every((k) => !params.get(k) || String(r[k]) === params.get(k).slice(3)));
      return { ok: true, status: 200, data: hit };
    }
    for (const r of body) {
      const at = rows.findIndex((x) => x.project_id === r.project_id && x.email === r.email);
      if (at >= 0) { if (!/merge-duplicates/.test(headers.Prefer || '')) return { ok: false, status: 409, error: 'duplicate key' }; rows[at] = { ...rows[at], ...r }; } else rows.push({ ...r });
    }
    return { ok: true, status: 201, data: body };
  };
  return { rows, seen, restore() { supabase.sbQuery = origQuery; supabase.isConfigured = origConfigured; } };
}

test('blanks are filled from the contact, and a missing first name reads naturally', () => {
  assert.equal(email.fillBlanks('Hi {{firstName}}!', email.contactValues(contact)), 'Hi Maria!');
  assert.equal(email.fillBlanks('Hi {{ firstName }}!', email.contactValues({ data: {} })), 'Hi there!');
});

test('an unsubscribe token reads back, and a forged or cut-short one does not', () => {
  const token = email.makeUnsubscribeToken({ projectId: 'p1', email: 'Maria@Example.com', contactId: 'c1' });
  assert.deepEqual(email.readUnsubscribeToken(token), { projectId: 'p1', email: 'maria@example.com', contactId: 'c1' });
  const [payload, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ p: 'p2', e: 'maria@example.com', c: 'c1' })).toString('base64url');
  assert.equal(email.readUnsubscribeToken(`${forged}.${sig}`), null);
  assert.equal(email.readUnsubscribeToken(`${payload}.`), null);
  assert.equal(email.readUnsubscribeToken(token.slice(0, -3)), null);
  assert.equal(email.readUnsubscribeToken(''), null);
});

test('the composed email carries an unsubscribe link in both versions and escapes the message', () => {
  const c = email.composeContactEmail({ subject: 'Hi', body: 'a <b>bold</b> move', siteName: 'Acme', unsubscribeLink: 'https://x.test/u?t=1' });
  assert.match(c.text, /unsubscribe: https:\/\/x\.test\/u\?t=1/);
  assert.match(c.html, /href="https:\/\/x\.test\/u\?t=1"/);
  assert.ok(!c.html.includes('<b>bold</b>'));
});

test('a send goes out through the mail path, then is logged as "Email sent"', async () => {
  const sent = []; const notes = [];
  const r = await email.sendContactEmail({ contact, subject: 'Hello', body: 'Body', scope, origin: 'https://app.test', siteName: 'Acme' }, {
    isUnsubscribed: async () => ({ ok: true, data: false }),
    sendEmail: async (m) => { sent.push(m); return { ok: true }; },
    addNote: async (id, n) => { notes.push({ id, ...n }); return { ok: true }; },
    recordSent: async () => ({ ok: true }),
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { logged: true, tracked: true });
  assert.equal(sent[0].to, 'maria@example.com');
  assert.equal(sent[0].replyTo, 'staff@site.test');
  assert.match(sent[0].html, /api\/public\/crm-unsubscribe\?t=/);
  assert.equal(notes[0].kind, 'email_sent');
  assert.equal(notes[0].id, 'c1');
  assert.match(notes[0].body, /^Subject: Hello/);
});

const replyRun = async (replyDomain, over = {}) => {
  const sent = []; const reserved = []; const attached = []; const recorded = []; const discarded = [];
  const r = await email.sendContactEmail({ contact, subject: 'Hello', body: 'Body', scope, origin: 'https://app.test' }, {
    replyDomain,
    isUnsubscribed: async () => ({ ok: true, data: false }),
    sendEmail: async (m) => { sent.push(m); return { ok: true, data: { id: 'em_1' } }; },
    addNote: async () => ({ ok: true }),
    reserveReply: async (x) => { reserved.push(x); return { ok: true, data: { id: 'crmmail_1' } }; },
    attachSent: async (row, id) => { attached.push({ row, id }); return { ok: true }; },
    recordSent: async (x) => { recorded.push(x); return { ok: true }; },
    discardReserved: async (row) => { discarded.push(row); return { ok: true }; },
    ...over,
  });
  return { r, sent: sent[0], reserved: reserved[0], attached: attached[0], recorded: recorded[0], discarded };
};

test('SC-1163: with the reply domain set each email gets its own Reply address, saved before it goes with the staff address; unset, the staff address as before', async () => {
  const a = await replyRun('reply.test');
  const b = await replyRun('reply.test');
  assert.match(a.sent.replyTo, /^r-[0-9a-f]{32}@reply\.test$/);
  assert.notEqual(a.sent.replyTo, b.sent.replyTo);
  assert.equal(`r-${a.reserved.replyKey}@reply.test`, a.sent.replyTo);
  assert.equal(a.reserved.staffEmail, 'staff@site.test');
  assert.equal(a.attached.id, 'em_1');
  assert.equal(a.recorded, undefined);
  const off = await replyRun('');
  assert.equal(off.sent.replyTo, 'staff@site.test');
  assert.equal(off.reserved, undefined);
  assert.ok(off.recorded && !('replyKey' in off.recorded));
});

test('SC-1163: when the reply key cannot be saved first, the email goes with the staff member\'s own Reply address', async () => {
  const x = await replyRun('reply.test', { reserveReply: async () => ({ ok: false, status: 500, error: 'column reply_key does not exist' }) });
  assert.equal(x.r.ok, true);
  assert.equal(x.sent.replyTo, 'staff@site.test');
  assert.equal(x.attached, undefined);
  assert.ok(x.recorded, 'the plain delivery record is still kept');
});

test('SC-1163: an email that failed to send gives its reserved reply key back', async () => {
  const x = await replyRun('reply.test', { sendEmail: async () => ({ ok: false, status: 500, error: 'no key' }) });
  assert.equal(x.r.ok, false);
  assert.deepEqual(x.discarded, [{ id: 'crmmail_1' }]);
});

test('SC-1163: a reply address whose delivery record could not be finished still sends and says it is untracked', async () => {
  const x = await replyRun('reply.test', { attachSent: async () => ({ ok: false, error: 'down' }) });
  assert.equal(x.r.ok, true);
  assert.match(x.sent.replyTo, /^r-/);
  assert.equal(x.r.data.tracked, false);
});

test('an unsubscribed address is refused and nothing is sent or logged', async () => {
  let called = false;
  const r = await email.sendContactEmail({ contact, subject: 'Hello', body: 'Body', scope, origin: 'https://a.test' }, {
    isUnsubscribed: async () => ({ ok: true, data: true }),
    sendEmail: async () => { called = true; return { ok: true }; },
    addNote: async () => { called = true; return { ok: true }; },
  });
  assert.equal(r.ok, false);
  assert.equal(r.status, 409);
  assert.equal(r.unsubscribed, true);
  assert.equal(called, false);
});

test('when the unsubscribe list cannot be read, nothing is sent', async () => {
  let called = false;
  const r = await email.sendContactEmail({ contact, subject: 'Hello', body: 'Body', scope, origin: 'https://a.test' }, {
    isUnsubscribed: async () => ({ ok: false, status: 503, error: 'down' }),
    sendEmail: async () => { called = true; return { ok: true }; },
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /nothing was sent/);
  assert.equal(called, false);
});

test('a failed send is an error and is not logged', async () => {
  let logged = false;
  const r = await email.sendContactEmail({ contact, subject: 'Hello', body: 'Body', scope, origin: 'https://a.test' }, {
    isUnsubscribed: async () => ({ ok: true, data: false }),
    sendEmail: async () => ({ ok: false, status: 500, error: 'Resend key missing' }),
    addNote: async () => { logged = true; return { ok: true }; },
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /Resend key missing/);
  assert.equal(logged, false);
});

test('an email that went out but could not be logged says so', async () => {
  const r = await email.sendContactEmail({ contact, subject: 'Hello', body: 'Body', scope, origin: 'https://a.test' }, {
    isUnsubscribed: async () => ({ ok: true, data: false }),
    sendEmail: async () => ({ ok: true }),
    addNote: async () => ({ ok: false, error: 'table missing' }),
    recordSent: async () => ({ ok: true }),
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { logged: false, logError: 'table missing', tracked: true });
});

test('empty subject, empty message and a contact with no address are refused', async () => {
  const deps = { isUnsubscribed: async () => ({ ok: true, data: false }), sendEmail: async () => ({ ok: true }) };
  assert.equal((await email.sendContactEmail({ contact, subject: ' ', body: 'x', scope }, deps)).status, 400);
  assert.equal((await email.sendContactEmail({ contact, subject: 'x', body: ' ', scope }, deps)).status, 400);
  assert.equal((await email.sendContactEmail({ contact: { id: 'c', email: null }, subject: 'x', body: 'x', scope }, deps)).status, 400);
});

test('the unsubscribe list: saving twice is fine, is per project, and keyed by address', async () => {
  const db = installFakeDb();
  try {
    assert.equal((await email.addUnsubscribe({ projectId: 'p1', email: 'Maria@Example.com', contactId: 'c1' })).ok, true);
    assert.equal((await email.addUnsubscribe({ projectId: 'p1', email: 'maria@example.com', contactId: 'c9' })).ok, true);
    assert.equal(db.rows.length, 1);
    assert.equal(db.rows[0].project_id, 'p1');
    assert.equal(db.rows[0].owner_user_id !== undefined, true);
    assert.match(db.seen[0].headers.Prefer, /merge-duplicates/);
    assert.equal((await email.isUnsubscribed('MARIA@example.com', { projectId: 'p1' })).data, true);
    assert.equal((await email.isUnsubscribed('maria@example.com', { projectId: 'p2' })).data, false);
  } finally { db.restore(); }
});

test('a missing table or a database fault is never read as "not unsubscribed"', async () => {
  for (const opts of [{ missing: true }, { broken: true }]) {
    const db = installFakeDb(opts);
    try {
      const r = await email.isUnsubscribed('maria@example.com', { projectId: 'p1' });
      assert.equal(r.ok, false);
      const add = await email.addUnsubscribe({ projectId: 'p1', email: 'maria@example.com' });
      assert.equal(add.ok, false);
    } finally { db.restore(); }
  }
});

test('the public page: GET changes nothing, POST unsubscribes, a forged link is a 404', async () => {
  const db = installFakeDb();
  const route = require('../../routes/crmUnsubscribe');
  const token = email.makeUnsubscribeToken({ projectId: 'p1', email: 'maria@example.com', contactId: 'c1' });
  const call = async (method, url, form) => {
    const { EventEmitter } = require('node:events');
    const req = new EventEmitter();
    req.method = method; req.url = url; req.headers = {}; req.socket = { remoteAddress: '203.0.113.9' };
    const out = { status: 0, body: '' };
    const res = { writeHead(s) { out.status = s; }, setHeader() {}, end(b) { out.body = String(b || ''); }, getHeader() {} };
    const pending = route.handle(req, res, '/api/public/crm-unsubscribe', method);
    setImmediate(() => { if (form) req.emit('data', form); req.emit('end'); });
    await pending;
    return out;
  };
  try {
    const get = await call('GET', `/api/public/crm-unsubscribe?t=${encodeURIComponent(token)}`);
    assert.equal(get.status, 200);
    assert.match(get.body, /<form method="POST"/);
    assert.equal(db.rows.length, 0, 'opening the link must not unsubscribe anyone');
    assert.equal((await call('GET', '/api/public/crm-unsubscribe?t=forged.abc')).status, 404);
    assert.equal((await call('POST', '/api/public/crm-unsubscribe', 't=forged.abc')).status, 404);
    assert.equal(db.rows.length, 0);
    const post = await call('POST', '/api/public/crm-unsubscribe', `t=${encodeURIComponent(token)}`);
    assert.equal(post.status, 200);
    assert.match(post.body, /You are unsubscribed/);
    assert.equal(db.rows.length, 1);
  } finally { db.restore(); }
});

// ── Designed emails (SC-1169) ───────────────────────────────────────────────

const PAGE = '<html><head><title>T</title></head><body><table><tr><td><a href="https://a.test/gift#join=x.y" target="_blank"><img src="https://a.test/p.gif" alt="Pull the ribbon" /></a></td></tr><tr><td><p>Dear {{firstName}} &amp; co</p></td></tr></table></body></html>';
const designDeps = (html = PAGE, rows = [{ id: 7, name: 'Gift', subject: 'S', emailFunction: '' }, { id: 8, name: 'Confirm', emailFunction: 'signup_confirmation' }]) => ({
  listPageTemplates: async (limit, sc, opts) => { assert.equal(sc.projectId, 'p1'); assert.equal(opts.templateKind, 'email'); return { ok: true, data: rows }; },
  render: () => html,
});

test('SC-1169: the list leaves out sign-up emails, and a failed read is an error', async () => {
  assert.deepEqual((await email.listDesigns(scope, designDeps())).data.map((d) => d.id), [7]);
  assert.equal((await email.listDesigns(scope, { listPageTemplates: async () => ({ ok: false, status: 503, error: 'down' }) })).ok, false);
  assert.equal((await email.listDesigns({}, designDeps())).ok, false);
  const threw = await email.listDesigns(scope, { listPageTemplates: async () => { throw new Error('no answer in time'); } });
  assert.deepEqual([threw.ok, threw.error], [false, 'no answer in time']);
});

test('SC-1169: a design is filled in for the contact, with a readable text version, and a name cannot add markup', async () => {
  const r = await email.renderDesign({ designId: '7', contact: { email: 'a@b.test', data: { first_name: '<b>Eve' } }, scope }, designDeps());
  assert.equal(r.ok, true);
  assert.match(r.data.html, /Dear &lt;b&gt;Eve &amp; co/);
  assert.equal(r.data.text, 'Pull the ribbon: https://a.test/gift#join=x.y\nDear <b>Eve & co');
});

test('SC-1169: an unknown design, a sign-up design, an unlinked button and an empty design are refused', async () => {
  const go = (id, deps) => email.renderDesign({ designId: id, contact, scope }, deps);
  assert.equal((await go('99', designDeps())).status, 404);
  assert.equal((await go('8', designDeps())).status, 404);
  assert.match((await go('7', designDeps('<body><a href="{{ .ConfirmationURL }}">Go</a></body>'))).error, /button with no link/);
  assert.match((await go('7', designDeps('<body><table></table></body>'))).error, /is empty/);
});

test('SC-1169: a designed email is sent as designed, with the unsubscribe line inside it, and logged by name', async () => {
  const design = (await email.renderDesign({ designId: '7', contact, scope }, designDeps())).data;
  const sent = []; const notes = [];
  const deps = {
    isUnsubscribed: async () => ({ ok: true, data: false }), sendEmail: async (m) => { sent.push(m); return { ok: true }; },
    addNote: async (id, n) => { notes.push(n); return { ok: true }; }, recordSent: async () => ({ ok: true }), replyDomain: '',
  };
  const r = await email.sendContactEmail({ contact, subject: 'Hello', design, scope, origin: 'https://app.test', siteName: 'Acme' }, deps);
  assert.equal(r.ok, true);
  assert.match(sent[0].html, /<img src="https:\/\/a\.test\/p\.gif"/);
  assert.match(sent[0].html, /crm-unsubscribe\?t=[^"]+">Unsubscribe<\/a><\/p><\/body>/);
  assert.match(sent[0].text, /Pull the ribbon: https:\/\/a\.test\/gift#join=x\.y[\s\S]*unsubscribe: /);
  assert.match(notes[0].body, /Design: Gift/);
  const refused = await email.sendContactEmail({ contact, subject: 'Hello', design, scope, origin: 'https://app.test' }, { ...deps, isUnsubscribed: async () => ({ ok: true, data: true }) });
  assert.equal(refused.unsubscribed, true);
  assert.equal(sent.length, 1);
});
