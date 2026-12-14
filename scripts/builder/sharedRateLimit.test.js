'use strict';

/**
 * SC-963: the speed limit on public form submissions is counted in a shared
 * store, so two server copies see one total; a broken store lets people
 * through. The submit endpoint is driven through routes/crm.js with an
 * in-memory stand-in for the database and its counting function.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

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
    'lib/crmFormConfirmation.js': null,
    'routes/crm.js': null,
  });
  const route = require('../../routes/crm.js');
  async function submit({ ip = '203.0.113.5', form = 'form_1', config = 'cfg_1', n = 0 } = {}) {
    const res = { statusCode: 0, body: '', setHeader() {}, end(chunk) { this.body = chunk || ''; } };
    const req = {
      method: 'POST',
      url: '/api/crm/contact-submit',
      headers: { host: DOMAIN },
      socket: { remoteAddress: ip },
      body: { crmConfigId: config, crm_form_id: form, email: `t${n}@example.com`, data: {} },
    };
    await route.handle(req, res, '/api/crm/contact-submit', 'POST');
    return { status: res.statusCode, payload: JSON.parse(res.body) };
  }
  return { submit, contacts, submissions, mail, restore };
}

test('6th submission in a minute is quietly refused', async () => {
  const app = loadRoute();
  try {
    await withQuietWarnings(async (warnings) => {
      for (let n = 1; n <= 5; n += 1) assert.equal((await app.submit({ n })).status, 200);
      assert.equal(app.contacts.length, 5);
      const sent = app.mail.length;
      const sixth = await app.submit({ n: 6 });
      assert.equal(sixth.status, 200);
      assert.equal(sixth.payload.message, 'Thank you!');
      assert.equal(app.contacts.length, 5, 'no contact');
      assert.equal(app.submissions.length, 5, 'no submission record');
      assert.equal(app.mail.length, sent, 'no email');
      assert.ok(warnings.some((line) => line.includes('crm.submit.ip')), 'the log names the limit');
      await app.submit({ ip: '203.0.113.6', n: 7 });
      assert.equal(app.contacts.length, 6, 'another address is not affected');
    });
  } finally {
    app.restore();
  }
});

test('over the form hourly cap the message is saved but nothing is emailed', async () => {
  const app = loadRoute();
  try {
    await withQuietWarnings(async (warnings) => {
      for (let n = 1; n <= 60; n += 1) await app.submit({ ip: `198.51.100.${n}`, n });
      assert.equal(app.contacts.length, 60);
      const sent = app.mail.length;
      assert.ok(sent > 0, 'under the cap the alerts go out');
      const over = await app.submit({ ip: '198.51.100.200', n: 61 });
      assert.equal(over.status, 200);
      assert.equal(app.contacts.length, 61, 'the contact is kept');
      assert.equal(app.submissions.length, 61, 'the submission is kept');
      assert.equal(app.mail.length, sent, 'no email');
      assert.ok(warnings.some((line) => line.includes('crm.submit.form')));
      await app.submit({ ip: '198.51.100.201', form: 'form_2', n: 62 });
      assert.equal(app.mail.length, sent + 1, 'another form has its own cap');
    });
  } finally {
    app.restore();
  }
});

test('made-up form and CRM ids share one cap for the project', async () => {
  const app = loadRoute({ unknownForms: true });
  try {
    await withQuietWarnings(async () => {
      for (let n = 1; n <= 60; n += 1) {
        await app.submit({ ip: `198.51.100.${n}`, form: `fake_${n}`, config: `cfg_${n}`, n });
      }
      const sent = app.mail.length;
      await app.submit({ ip: '198.51.100.200', form: 'fake_new', config: 'cfg_new', n: 61 });
      assert.equal(app.mail.length, sent, 'inventing an id does not start a new count');
      assert.equal(app.contacts.length, 61);
    });
  } finally {
    app.restore();
  }
});

test('store down lets the submission through, and says so in the log', async () => {
  const app = loadRoute({ counterDown: true });
  try {
    await withQuietWarnings(async (warnings) => {
      for (let n = 1; n <= 8; n += 1) assert.equal((await app.submit({ n })).status, 200);
      assert.equal(app.contacts.length, 8);
      assert.ok(warnings.some((line) => line.includes('could not be counted')));
    });
  } finally {
    app.restore();
  }
});

test('two server copies sharing one store see one combined count', async () => {
  const { createSharedLimiter } = require('../../lib/sharedRateLimit.js');
  const count = sharedStore();
  const copyA = createSharedLimiter({ count });
  const copyB = createSharedLimiter({ count });
  await withQuietWarnings(async () => {
    const answers = [];
    for (let i = 0; i < 6; i += 1) answers.push(await (i % 2 ? copyB : copyA)('crm.submit.ip', '203.0.113.7'));
    assert.deepEqual(answers, [true, true, true, true, true, false]);
  });
});

test('the confirmation caps use the shared count, and keep the memory count when it is down', async () => {
  const { createSharedLimiter } = require('../../lib/sharedRateLimit.js');
  const seen = [];
  const shared = createSharedLimiter({ count: async (bucket, subject) => { seen.push([bucket, subject]); return 2; } });
  const down = createSharedLimiter({ count: async () => { throw new Error('down'); } });
  await withQuietWarnings(async () => {
    assert.equal(await shared('crm.confirmation.recipient', 'a@example.com'), false);
    assert.equal(seen[0][0], 'crm.confirmation.recipient');
    assert.doesNotMatch(seen[0][1], /@/, 'the address is stored hashed');
    assert.equal(await down('crm.confirmation.recipient', 'b@example.com', { memoryFallback: true }), true);
    assert.equal(await down('crm.confirmation.recipient', 'b@example.com', { memoryFallback: true }), false);
  });

  const app = loadRoute();
  try {
    const calls = [];
    const supabase = require('../../lib/supabase.js');
    const original = supabase.sbQuery;
    supabase.sbQuery = async (options) => { calls.push(options.body?.p_bucket); return original(options); };
    const { sendVisitorConfirmation } = require('../../lib/crmFormConfirmation.js');
    const { normalizeFormHandling } = require('../../lib/crmFormHandling.js');
    const form = { handling: normalizeFormHandling({ confirmationEnabled: true, confirmationSubject: 'Hi', confirmationBody: 'Got it' }) };
    const input = { projectId: PROJECT_ID, form, email: 'v@example.com', data: {}, ip: '203.0.113.8' };
    await withQuietWarnings(async () => {
      assert.equal((await sendVisitorConfirmation(input)).sent, true);
      assert.equal((await sendVisitorConfirmation(input)).reason, 'throttled');
    });
    assert.deepEqual(calls.slice(0, 2), ['crm.confirmation.recipient', 'crm.confirmation.ip']);
  } finally {
    app.restore();
  }
});
