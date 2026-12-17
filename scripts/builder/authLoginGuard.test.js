'use strict';

/**
 * SC-1077: wrong passwords are counted per account and per address, and a
 * locked account refuses even the right password.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLoginGuard, MAX_FAILURES, MAX_FAILURES_PER_ADDRESS, resetMemoryForTests, memorySizeForTests, MEMORY_MAX_ENTRIES } = require('../../lib/authLoginGuard');

function fakeStore() {
  const rows = new Map();
  return {
    rows,
    add: async (key) => { rows.set(key, (rows.get(key) || 0) + 1); return rows.get(key); },
    clear: async (key) => { rows.delete(key); },
    refund: async (key, expected) => { if (rows.get(key) === expected) rows.set(key, expected - 1); },
  };
}

const attempt = { surface: 'auth.login', email: 'a@example.com', address: '1.1.1.1' };

// One sign-in try the way the route makes it; `right` says whether the password was correct.
async function tryOnce(guard, who, right = false) {
  const begun = await guard.beginAttempt(who);
  if (begun.locked) return 'locked';
  if (right) { await guard.recordSuccess(who, begun); return 'in'; }
  await guard.recordFailure(who);
  return 'wrong';
}

test('the sixth try is refused even with the right password', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  for (let i = 0; i < MAX_FAILURES; i += 1) assert.equal(await tryOnce(guard, attempt), 'wrong');
  assert.equal(await tryOnce(guard, attempt, true), 'locked');
  // The same account from a different address is locked too.
  assert.equal(await tryOnce(guard, { ...attempt, address: '9.9.9.9' }, true), 'locked');
});

test('guesses sent all at once: no more than MAX_FAILURES get a password check', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  const results = await Promise.all(Array.from({ length: 40 }, (_, i) => tryOnce(guard, { ...attempt, address: `10.0.0.${i}` })));
  assert.equal(results.filter((r) => r === 'wrong').length, MAX_FAILURES);
  assert.equal(results.filter((r) => r === 'locked').length, 35);
});

test('correct sign-ins never lock anyone, however many', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  for (let i = 0; i < 50; i += 1) assert.equal(await tryOnce(guard, attempt, true), 'in');
});

test('a correct password starts the wrong-password count over', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  for (let i = 0; i < MAX_FAILURES - 1; i += 1) await tryOnce(guard, attempt);
  assert.equal(await tryOnce(guard, attempt, true), 'in');
  for (let i = 0; i < MAX_FAILURES; i += 1) assert.equal(await tryOnce(guard, attempt), 'wrong');
});

test('a failed lookup is taken back and never locks the account', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  for (let i = 0; i < 20; i += 1) {
    const begun = await guard.beginAttempt(attempt);
    assert.equal(begun.locked, false);
    await guard.refundAttempt(attempt, begun);
  }
  assert.equal(await tryOnce(guard, attempt, true), 'in');
});

test('one address guessing across many accounts is stopped', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  for (let i = 0; i < MAX_FAILURES_PER_ADDRESS; i += 1) {
    await tryOnce(guard, { ...attempt, email: `user${i}@example.com` });
  }
  assert.equal(await tryOnce(guard, { ...attempt, email: 'fresh@example.com' }), 'locked');
});

test('one address guessing at many accounts all at once: no more than the address limit get a password check', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  const results = await Promise.all(Array.from({ length: 100 }, (_, i) => tryOnce(guard, { ...attempt, email: `user${i}@example.com` })));
  assert.equal(results.filter((r) => r === 'wrong').length, MAX_FAILURES_PER_ADDRESS);
  assert.equal(results.filter((r) => r === 'locked').length, 100 - MAX_FAILURES_PER_ADDRESS);
});

test('correct sign-ins from one address (an office) never hit the address limit', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  for (let i = 0; i < MAX_FAILURES_PER_ADDRESS * 3; i += 1) {
    assert.equal(await tryOnce(guard, { ...attempt, email: `user${i}@example.com` }, true), 'in');
  }
});

test('a locked account is reported once per window, not on every refusal', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  let firsts = 0;
  for (let i = 0; i < 15; i += 1) {
    const begun = await guard.beginAttempt(attempt);
    if (begun.locked && begun.firstRefusal) firsts += 1;
  }
  assert.equal(firsts, 1);
});

test('the memory fallback is used only when the database cannot count, and it is capped', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  for (let i = 0; i < 50; i += 1) await tryOnce(guard, { ...attempt, email: `u${i}@example.com`, address: `5.5.5.${i}` });
  assert.equal(memorySizeForTests(), 0);
  const down = async () => { throw new Error('down'); };
  const broken = createLoginGuard({ add: down, clear: down, refund: down });
  for (let i = 0; i < MEMORY_MAX_ENTRIES + 500; i += 1) await broken.beginAttempt({ ...attempt, email: `m${i}@example.com`, address: `6.6.${i}` });
  assert.ok(memorySizeForTests() <= MEMORY_MAX_ENTRIES);
});

test('the same email on two sites is two accounts', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  const a = { surface: 'admin.login', projectId: 'p1', email: 'x@example.com', address: '2.2.2.2' };
  for (let i = 0; i < MAX_FAILURES; i += 1) await tryOnce(guard, a);
  assert.equal(await tryOnce(guard, a), 'locked');
  assert.equal(await tryOnce(guard, { ...a, projectId: 'p2', address: '3.3.3.3' }), 'wrong');
});

test('a broken database falls back to this server\'s own count', async () => {
  resetMemoryForTests();
  const down = async () => { throw new Error('down'); };
  const guard = createLoginGuard({ add: down, clear: down, refund: down });
  for (let i = 0; i < MAX_FAILURES; i += 1) await tryOnce(guard, attempt);
  assert.equal(await tryOnce(guard, attempt, true), 'locked');
});

test('the locked message says "up to" and a failed lookup answers 503', () => {
  const { LOCKED_MESSAGE } = require('../../lib/authLoginGuard');
  assert.match(LOCKED_MESSAGE, /up to 15 minutes/);
  const fs = require('node:fs');
  const store = fs.readFileSync(require.resolve('../../lib/projectAdminStore.js'), 'utf8');
  assert.match(store, /if \(!result\.ok\) return \{ ok: false, status: 503/);
});

test('the sign-in routes ask the guard and the site sign-in binds the project to the host', () => {
  const fs = require('node:fs');
  const auth = fs.readFileSync(require.resolve('../../routes/auth.js'), 'utf8');
  const admin = fs.readFileSync(require.resolve('../../routes/projectAdmin.js'), 'utf8');
  assert.match(auth, /loginGuard\.beginAttempt\(attempt\)[\s\S]*authenticateUser\(/);
  const login = admin.slice(admin.indexOf("'/api/admin/auth/login'"), admin.indexOf("'/api/admin/auth/me'"));
  assert.match(login, /resolvePublicProjectForRequest[\s\S]*loginGuard\.beginAttempt[\s\S]*authenticateAdminUser/);
});
