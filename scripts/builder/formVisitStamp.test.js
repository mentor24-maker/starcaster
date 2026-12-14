'use strict';

/**
 * SC-964: the page-visit stamp on public form submissions. A forged, too-fast
 * or expired stamp is thanked and dropped; no stamp at all is let through.
 * Driven through routes/crm.js with in-memory stand-ins.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeFormVisitStamp, checkFormVisitStamp, MAX_AGE_MS } = require('../../lib/formVisitStamp');

const PROJECT_ID = 'proj_1';
const DOMAIN = 'tenant.example.com';

/** What docs/SQL/public_submit_counts.sql's function does, in memory. */
function sharedStore() {
  const rows = new Map();
  return async (bucket, subject) => {
    const key = `${bucket}|${subject}`;
    rows.set(key, (rows.get(key) || 0) + 1);
    return rows.get(key);
  };
}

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

async function withQuietWarnings(run) {
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => { warnings.push(args.join(' ')); };
  try {
    await run(warnings);
  } finally {
    console.warn = original;
  }
}

function loadRoute({ counterDown = false, unknownForms = false } = {}) {
  const contacts = [];
  const submissions = [];
  const mail = [];
  const count = sharedStore();
  const restore = swapModules({
    'lib/supabase.js': {
      isConfigured: () => true,
      tableConfig: () => ({}),
      sbQuery: async ({ table, body }) => {
        if (table !== 'rpc/count_public_submit') return { ok: true, status: 200, data: [] };
        if (counterDown) return { ok: false, status: 404, error: 'function not found' };
        return { ok: true, status: 200, data: await count(body.p_bucket, body.p_subject) };
      },
    },
    'lib/publicSiteHostBinding.js': {
      resolvePublicProjectForRequest: async () => ({ ok: true, projectId: PROJECT_ID }),
    },
    // Ownership is tested in crmConfigWriteScope.test.js.
    'lib/crmConfigStore.js': { getConfig: async (id, scope) => ({ id, projectId: scope?.projectId || '' }), listConfigs: async () => [] },
    'lib/crmContactsStore.js': {
      createContact: async (row) => {
        contacts.push(row);
        return { id: `ct_${contacts.length}`, ...row };
      },
      listContacts: async () => [],
      findContactByEmail: async () => null,
      getContact: async () => null,
      updateContact: async () => null,
      deleteContact: async () => null,
    },
    'lib/crmFormSubmissionsStore.js': {
      recordPublicSubmission: async (row) => { submissions.push(row); },
      listSubmissions: async () => [],
      countSubmissionsByForm: async () => ({}),
      formForSubmission: async (id) => (id && !unknownForms ? { id, name: 'Contact us', fields: [] } : null),
      contactSourceForForm: () => 'form',
    },
    'lib/projectSiteSettingsStore.js': { getContactAlertEmails: async () => ['team@example.com'] },
    'lib/projectsStore.js': { getPublicProjectById: async () => ({ ok: true, data: { name: 'Tenant' } }) },
    'lib/crmFormRedirectPage.js': { findFormRedirectPage: async () => ({ page: null }) },
    'lib/mailer.js': { sendEmail: async (message) => { mail.push(message); return { ok: true }; } },
    'lib/activityLog.js': { logActivity: () => {} },
    'lib/rateLimiter.js': null,
    'lib/sharedRateLimit.js': null,
    'lib/formVisitStamp.js': null,
    'lib/crmFormConfirmation.js': null,
    'routes/crm.js': null,
  });
  const route = require('../../routes/crm.js');
  async function submit({ ip = '203.0.113.5', form = 'form_1', config = 'cfg_1', n = 0, stamp } = {}) {
    const res = { statusCode: 0, body: '', setHeader() {}, end(chunk) { this.body = chunk || ''; } };
    const req = {
      method: 'POST',
      url: '/api/crm/contact-submit',
      headers: { host: DOMAIN },
      socket: { remoteAddress: ip },
      body: { crmConfigId: config, crm_form_id: form, email: `t${n}@example.com`, data: {}, ...(stamp === undefined ? {} : { _stamp: stamp }) },
    };
    await route.handle(req, res, '/api/crm/contact-submit', 'POST');
    return { status: res.statusCode, payload: JSON.parse(res.body) };
  }
  return { submit, contacts, submissions, mail, restore };
}

const ago = (ms) => makeFormVisitStamp(Date.now() - ms);

async function expectRefused(stamp, reason, extra = {}) {
  const app = loadRoute();
  try {
    await withQuietWarnings(async (warnings) => {
      const answer = await app.submit({ stamp });
      assert.equal(answer.status, 200);
      assert.equal(answer.payload.message, 'Thank you!');
      assert.equal(Boolean(answer.payload.stampExpired), Boolean(extra.expired));
      assert.equal(app.contacts.length, 0, 'no contact');
      assert.equal(app.submissions.length, 0, 'no submission record');
      assert.equal(app.mail.length, 0, 'no email');
      assert.ok(warnings.some((w) => w.includes(`${reason} page-visit stamp (form form_1`)), warnings.join('\n'));
    });
  } finally {
    app.restore();
  }
}

test('no stamp is accepted and logged', async () => {
  const app = loadRoute();
  try {
    await withQuietWarnings(async (warnings) => {
      assert.equal((await app.submit()).status, 200);
      assert.equal(app.contacts.length, 1);
      assert.equal(app.submissions.length, 1);
      assert.ok(app.mail.length > 0);
      assert.ok(warnings.some((w) => w.includes('unstamped form submission (form form_1')), warnings.join('\n'));
    });
  } finally {
    app.restore();
  }
});

test('a stamp of the right age is accepted', async () => {
  const app = loadRoute();
  try {
    await withQuietWarnings(async (warnings) => {
      assert.equal((await app.submit({ stamp: ago(10_000) })).status, 200);
      assert.equal(app.contacts.length, 1);
      assert.ok(!warnings.some((w) => w.includes('stamp')), warnings.join('\n'));
    });
  } finally {
    app.restore();
  }
});

test('forged stamp refused quietly', async () => {
  const [issued] = ago(10_000).split('.');
  await expectRefused('forged', 'forged');
  await expectRefused(`${issued}.${'A'.repeat(43)}`, 'forged');
  // A real signature moved onto another time.
  await expectRefused(`${Number(issued) - 1000}.${ago(10_000).split('.')[1]}`, 'forged');
  await expectRefused(12345, 'forged');
});

test('stamp under 3 seconds refused quietly', async () => {
  await expectRefused(ago(500), 'too-fast');
});

test('stamp over 6 hours refused quietly', async () => {
  await expectRefused(ago(MAX_AGE_MS + 60_000), 'expired', { expired: true });
});

test('a stamp signed under another secret does not pass', () => {
  const before = process.env.SUPABASE_SERVICE_KEY;
  try {
    process.env.SUPABASE_SERVICE_KEY = 'one';
    const stamp = ago(10_000);
    assert.equal(checkFormVisitStamp(stamp), 'ok');
    process.env.SUPABASE_SERVICE_KEY = 'two';
    assert.equal(checkFormVisitStamp(stamp), 'forged');
  } finally {
    if (before === undefined) delete process.env.SUPABASE_SERVICE_KEY;
    else process.env.SUPABASE_SERVICE_KEY = before;
  }
});

test('the stamp address is public, needs no project, and works on a client domain', () => {
  const { isPublicCrmRoute } = require('../../lib/projectAdminApiAuth');
  const { requireProjectContext } = require('../../lib/requireProjectContext');
  const fence = require('../../lib/clientDomainApiFence');
  assert.equal(isPublicCrmRoute('/api/crm/form-stamp', 'GET'), true);
  assert.equal(isPublicCrmRoute('/api/crm/form-stamp', 'POST'), false);
  assert.equal(requireProjectContext({}, '/api/crm/form-stamp', 'GET').ok, true);
  assert.equal(fence.isApiPathAllowedOnClientDomain('/api/crm/form-stamp', 'GET', { headers: {} }), true);
});

