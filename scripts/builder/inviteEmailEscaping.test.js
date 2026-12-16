'use strict';

/**
 * The two "you're invited" emails go out from the platform's own sender, so a
 * name somebody typed must arrive as text, and one account cannot send
 * unlimited invitations.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

function swapModules(modules) {
  const saved = new Map();
  for (const [relative, exports] of Object.entries(modules)) {
    const file = require.resolve(`../../${relative}`);
    saved.set(file, require.cache[file]);
    if (exports) require.cache[file] = { id: file, filename: file, loaded: true, exports };
    else delete require.cache[file];
  }
  return () => {
    for (const [file, previous] of saved) {
      if (previous) require.cache[file] = previous;
      else delete require.cache[file];
    }
  };
}

const EVIL = '<a href="https://evil.example/x">Click</a><img src=x onerror=alert(1)>';

function loadRoute({ limited = false } = {}) {
  const sent = [];
  const realStore = require('../../lib/ContactsStore.js');
  const restore = swapModules({
    'lib/ContactsStore.js': {
      ...realStore,
      getContact: async () => ({ ok: true, status: 200, data: { id: 'c1', email: 'victim@example.com', first_name: EVIL, last_name: '' } }),
    },
    'lib/projectsStore.js': {
      listProjectsForUser: async () => ({ ok: true, data: [{ id: 'p1', name: `Proj ${EVIL}` }] }),
    },
    'lib/contactProjectInvitationsStore.js': {
      createContactProjectInvitation: async () => ({ ok: true, data: { invitation: { id: 'i1' }, rawToken: 'tok' } }),
    },
    'lib/mailer.js': { sendEmail: async (mail) => { sent.push(mail); return { ok: true }; } },
    'lib/sharedRateLimit.js': { allowShared: async () => !limited },
    'lib/activityLog.js': { logActivity: () => {} },
    'routes/contacts.js': null,
  });
  const route = require('../../routes/contacts.js');
  async function invite() {
    const res = { statusCode: 0, body: '', setHeader() {}, end(chunk) { this.body = chunk || ''; } };
    const req = {
      method: 'POST', url: '/api/contacts/c1/invite-to-project', headers: { host: 'app.example.com' },
      socket: { remoteAddress: '203.0.113.5' }, body: { projectId: 'p1' },
      authUser: { id: 'u1' }, projectContext: { project: { id: 'p1' }, projects: [{ id: 'p1' }] },
    };
    await route.handle(req, res, '/api/contacts/c1/invite-to-project', 'POST');
    return { status: res.statusCode };
  }
  return { invite, sent, restore };
}

test('a contact or project name containing HTML arrives as text in the invitation', async () => {
  const app = loadRoute();
  try {
    const answer = await app.invite();
    assert.equal(answer.status, 200);
    assert.equal(app.sent.length, 1);
    const { html, subject } = app.sent[0];
    assert.ok(!html.includes('evil.example/x">'), 'no live link from a typed name');
    assert.ok(!html.includes('<img src=x'), 'no live image from a typed name');
    assert.ok(html.includes('&lt;a href=&quot;https://evil.example/x&quot;&gt;'));
    assert.ok(!/<[^>]*>/.test(subject), 'subject is plain text');
  } finally { app.restore(); }
});

test('an account over its invitation limit sends nothing', async () => {
  const app = loadRoute({ limited: true });
  try {
    const answer = await app.invite();
    assert.equal(answer.status, 429);
    assert.equal(app.sent.length, 0);
  } finally { app.restore(); }
});

test('the team invitation email escapes the project and inviter names', () => {
  const { buildInviteEmailHtml } = require('../../lib/teamInviteDelivery.js');
  const html = buildInviteEmailHtml({
    projectName: EVIL, inviterName: EVIL, inviteUrl: 'https://x.example/#invite=a"b', membershipRole: 'editor',
  });
  assert.ok(!html.includes('<a href="https://evil.example'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('a"b'));
});
