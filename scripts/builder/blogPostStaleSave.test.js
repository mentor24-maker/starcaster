'use strict';
// A blog post saved from a copy older than the stored one must be refused, and
// the editor's own second save must still go through. Runs against the local
// JSON store (no Supabase), the same code path as the database one for the check.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;
const store = require('../../lib/blogPostsStore');

test('stale post save is refused; current and repeat saves succeed', async (t) => {
  const created = await store.createPost({ title: 'Stale test post', body: 'one', status: 'draft' }, null);
  t.after(() => store.deletePost(created.id, null));
  const opened = created.updatedAt;
  await new Promise((r) => setTimeout(r, 5));

  const first = await store.updatePost(created.id, { title: 'Tab one title' }, null, { expectedUpdatedAt: opened });
  assert.equal(first.title, 'Tab one title');
  await new Promise((r) => setTimeout(r, 5));

  // Second tab still holds the date it opened with.
  await assert.rejects(
    store.updatePost(created.id, { body: 'tab two body' }, null, { expectedUpdatedAt: opened }),
    (e) => e instanceof store.BlogStaleError && e.status === 409 && e.code === 'STALE_EDITOR'
  );
  const afterRefusal = await store.getPost(created.id, null);
  assert.equal(afterRefusal.body, 'one');
  assert.equal(afterRefusal.title, 'Tab one title');

  // Same editor saving again with the date the last save returned.
  const second = await store.updatePost(created.id, { body: 'again' }, null, { expectedUpdatedAt: first.updatedAt });
  assert.equal(second.body, 'again');

  // Explicit overwrite and a caller that never read the post both go through.
  const over = await store.updatePost(created.id, { body: 'forced' }, null, { expectedUpdatedAt: opened, overwrite: true });
  assert.equal(over.body, 'forced');
  const blind = await store.updatePost(created.id, { tags: ['x'] }, null, { unread: true });
  assert.deepEqual(blind.tags, ['x']);

  // Leaving the date out is not "no opinion": with no date, no overwrite and no
  // unread flag the save is refused and nothing is written.
  await assert.rejects(
    store.updatePost(created.id, { body: 'no date' }, null),
    (e) => e instanceof store.BlogStaleError && e.status === 409 && e.code === 'STALE_EDITOR'
  );
  await assert.rejects(
    store.updatePost(created.id, { body: 'blank date' }, null, { expectedUpdatedAt: '' }),
    (e) => e instanceof store.BlogStaleError
  );
  assert.equal((await store.getPost(created.id, null)).body, 'forced');
});
