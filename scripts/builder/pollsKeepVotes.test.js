'use strict';

/**
 * SC-1073 — editing a poll must not erase the votes on answers that stay.
 * The database is replaced by a small in-memory fake that honours the
 * cascade (deleting an answer deletes its votes), as the real one does.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = '../../';
const supabase = require(`${ROOT}lib/supabase`);

let options;
let votes;
let failWrite;
let writes = [];

function fake({ method, table, query = '', body }) {
  const t = String(table);
  const q = decodeURIComponent(query);
  if (failWrite && failWrite(method, t)) return { ok: false, status: 500, error: 'boom' };
  if (t === 'builder_polls') writes.push(method);
  if (t === 'builder_polls') return { ok: true, data: [{}] };
  if (t === 'builder_poll_options') {
    if (method === 'GET') return { ok: true, data: options.filter((o) => q.includes(`poll_id=eq.${o.poll_id}`)) };
    if (method === 'PATCH') {
      const o = options.find((x) => q.includes(`id=eq.${x.id}`));
      Object.assign(o, body);
      return { ok: true, data: [o] };
    }
    if (method === 'POST') {
      for (const r of body) options.push({ id: `new${options.length}`, ...r });
      return { ok: true, data: body };
    }
    if (method === 'DELETE') {
      const ids = q.match(/id=in\.\((.*)\)/)[1].split(',');
      options = options.filter((o) => !ids.includes(o.id));
      votes = votes.filter((v) => !ids.includes(v.option_id));
      return { ok: true, data: [] };
    }
  }
  if (t === 'builder_poll_responses' && method === 'GET') {
    const ids = q.match(/option_id=in\.\((.*)\)/)[1].split(',');
    const hit = votes.filter((v) => ids.includes(v.option_id));
    return { ok: true, data: hit.slice(0, 1), count: hit.length };
  }
  return { ok: false, error: `unexpected ${method} ${t}` };
}

function load() {
  for (const key of Object.keys(require.cache)) if (key.includes('/lib/pollsStore')) delete require.cache[key];
  supabase.sbQuery = async (args) => fake(args);
  return require(`${ROOT}lib/pollsStore`);
}

function seed() {
  options = [
    { id: 'a', poll_id: 'p1', label: 'Yes', sort_order: 1 },
    { id: 'b', poll_id: 'p1', label: 'No', sort_order: 2 },
  ];
  votes = [{ id: 1, option_id: 'a' }, { id: 2, option_id: 'a' }, { id: 3, option_id: 'b' }];
  failWrite = null;
  writes = [];
}

test('editing the question with the same answers keeps every vote', async () => {
  seed();
  const { updatePoll } = load();
  await updatePoll('p1', { question: 'Fixed typo' }, [
    { id: 'a', label: 'Yes', sort_order: 1 },
    { id: 'b', label: 'No', sort_order: 2 },
  ]);
  assert.equal(votes.length, 3);
  assert.deepEqual(options.map((o) => o.id), ['a', 'b']);
});

test('a renamed answer keeps its votes; answers sent without ids match by label', async () => {
  seed();
  const { updatePoll } = load();
  await updatePoll('p1', {}, [{ id: 'a', label: 'Yes!', sort_order: 1 }, { label: 'no', sort_order: 2 }]);
  assert.equal(votes.length, 3);
  assert.equal(options.find((o) => o.id === 'a').label, 'Yes!');
});

test('removing an answer that has votes is refused until confirmed', async () => {
  seed();
  const { updatePoll } = load();
  await assert.rejects(
    updatePoll('p1', {}, [{ id: 'a', label: 'Yes', sort_order: 1 }]),
    (e) => e.code === 'VOTES_AT_RISK' && e.votes === 1,
  );
  assert.equal(options.length, 2);
  assert.equal(votes.length, 3);
  await updatePoll('p1', {}, [{ id: 'a', label: 'Yes', sort_order: 1 }], { confirmRemoveVotes: true });
  assert.equal(options.length, 1);
  assert.equal(votes.length, 2);
});

test('a failed answer write is reported, not swallowed', async () => {
  seed();
  const { updatePoll } = load();
  failWrite = (m, t) => m === 'POST' && t === 'builder_poll_options';
  await assert.rejects(
    updatePoll('p1', {}, [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }, { label: 'Maybe' }]),
    /Could not add the new answers/,
  );
});

test('a refused removal saves nothing, not even the question', async () => {
  seed();
  const { updatePoll } = load();
  await assert.rejects(
    updatePoll('p1', { question: 'Edited question' }, [{ id: 'a', label: 'Yes', sort_order: 1 }]),
    (e) => e.code === 'VOTES_AT_RISK',
  );
  assert.deepEqual(writes, []);
  assert.equal(options.length, 2);
});

test('the vote count comes from the database count, not the rows returned', async () => {
  seed();
  votes = Array.from({ length: 1500 }, (_, i) => ({ id: i, option_id: 'b' }));
  const { updatePoll } = load();
  await assert.rejects(
    updatePoll('p1', {}, [{ id: 'a', label: 'Yes' }]),
    (e) => e.votes === 1500,
  );
});
