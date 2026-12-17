'use strict';

/**
 * Messaging text stores (headlines, emails, ...) driven against a fake
 * database (SC-1090). Reads the PATCH body that was actually sent, because a
 * 200 carrying the right item would hide a row that lost its rating.
 * sbQuery is replaced in the module cache BEFORE the store loads (it is
 * destructured at load time).
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const SUPABASE = require.resolve('../../lib/supabase');
const SCOPE = require.resolve('../../lib/projectScope');
const TEXT_STORE = require.resolve('../../lib/messagingTextStore');
const HEADLINES = require.resolve('../../lib/messagingHeadlinesStore');
const EMAILS = require.resolve('../../lib/messagingEmailsStore');

const ALL = [SUPABASE, SCOPE, TEXT_STORE, HEADLINES, EMAILS];

function load(seedRow) {
  const row = { ...seedRow };
  const patches = [];
  async function sbQuery({ method, query = '', body }) {
    if (method === 'GET' && String(query).includes('select=project_id,owner_user_id')) {
      return { ok: true, status: 200, data: [] };
    }
    if (method === 'PATCH') {
      patches.push(body);
      Object.assign(row, body);
      return { ok: true, status: 200, data: [{ ...row }] };
    }
    if (method === 'POST') {
      const input = Array.isArray(body) ? body[0] : body;
      return { ok: true, status: 201, data: [{ id: 99, ...input }] };
    }
    return { ok: true, status: 200, data: [] };
  }
  for (const id of ALL) delete require.cache[id];
  require.cache[SUPABASE] = {
    id: SUPABASE, filename: SUPABASE, loaded: true,
    exports: {
      sbQuery,
      tableConfig: () => ({ messagingHeadlines: 'messaging_headlines', messagingEmails: 'messaging_emails' }),
    },
  };
  return { headlines: require(HEADLINES), emails: require(EMAILS), patches, row };
}

test.afterEach(() => { for (const id of ALL) delete require.cache[id]; });

const SEED = {
  id: 7, headline: 'Win more', topic: 'old', category: 'old',
  feedback: 'liked the verb', prompt_id: 12, quality_score: 4,
};

test('a topic-only update keeps the rating, notes and linked prompt', async () => {
  const { headlines, patches, row } = load(SEED);
  const res = await headlines.updateMessagingHeadline(7, { headline: 'Win more', topic: 'new' }, {});
  assert.equal(res.ok, true);
  assert.equal(patches.length, 1);
  assert.equal('feedback' in patches[0], false, 'feedback must not be in the write');
  assert.equal('quality_score' in patches[0], false, 'rating must not be in the write');
  assert.equal('prompt_id' in patches[0], false, 'linked prompt must not be in the write');
  assert.equal(row.quality_score, 4);
  assert.equal(row.feedback, 'liked the verb');
  assert.equal(res.data.topic, 'new');
});

test('a field that IS sent is still changed, including cleared to empty', async () => {
  const { headlines, row } = load(SEED);
  await headlines.updateMessagingHeadline(7, { headline: 'Win more', feedback: '', quality_score: 2 }, {});
  assert.equal(row.feedback, '');
  assert.equal(row.quality_score, 2);
  assert.equal(row.topic, 'old', 'an update that sent no topic leaves the topic');
});

test('a two-paragraph email reads back as two paragraphs', async () => {
  const { emails, patches } = load({ id: 3, email: 'x', topic: '' });
  const res = await emails.updateMessagingEmail(3, { email: 'Hello Sam,\n\nThanks for coming.\nSee you soon' }, {});
  assert.equal(res.ok, true);
  assert.equal(patches[0].email, 'Hello Sam,\n\nThanks for coming.\nSee you soon');
  assert.equal(res.data.email, 'Hello Sam,\n\nThanks for coming.\nSee you soon');
});

test('text over the limit is refused with the limit named, not cut', async () => {
  const { headlines, patches } = load(SEED);
  const long = 'a'.repeat(2001);
  const upd = await headlines.updateMessagingHeadline(7, { headline: long }, {});
  assert.equal(upd.ok, false);
  assert.equal(upd.status, 400);
  assert.match(upd.error, /limit is 2000/);
  assert.equal(patches.length, 0, 'nothing may be written');
  const cre = await headlines.createMessagingHeadline({ headline: long }, {});
  assert.equal(cre.ok, false);
  assert.match(cre.error, /limit is 2000/);
});

test('create still fills every column', async () => {
  const { headlines } = load(SEED);
  const res = await headlines.createMessagingHeadline({ headline: 'Fresh', topic: 't' }, {});
  assert.equal(res.ok, true);
  assert.equal(res.data.quality_score, 0);
});
