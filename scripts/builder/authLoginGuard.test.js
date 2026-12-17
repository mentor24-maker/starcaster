'use strict';

/**
 * SC-1077: wrong passwords are counted per account and per address, and a
 * locked account refuses even the right password.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLoginGuard, MAX_FAILURES, MAX_FAILURES_PER_ADDRESS, resetMemoryForTests } = require('../../lib/authLoginGuard');

function fakeStore() {
  const rows = new Map();
  return {
    read: async (key) => rows.get(key) || 0,
    add: async (key) => { rows.set(key, (rows.get(key) || 0) + 1); return rows.get(key); },
  };
}

const attempt = { surface: 'auth.login', email: 'a@example.com', address: '1.1.1.1' };

test('the account is locked after MAX_FAILURES wrong passwords, even for the right one', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  for (let i = 0; i < MAX_FAILURES; i += 1) {
    assert.equal((await guard.check(attempt)).locked, false, `attempt ${i + 1} is allowed`);
    await guard.recordFailure(attempt);
  }
  assert.equal((await guard.check(attempt)).locked, true);
  // The same account from a different address is locked too.
  assert.equal((await guard.check({ ...attempt, address: '9.9.9.9' })).locked, true);
});

test('checking does not count: successful sign-ins never lock anyone', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  for (let i = 0; i < 50; i += 1) assert.equal((await guard.check(attempt)).locked, false);
});

test('one address guessing across many accounts is stopped', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  for (let i = 0; i < MAX_FAILURES_PER_ADDRESS; i += 1) {
    await guard.recordFailure({ ...attempt, email: `user${i}@example.com` });
  }
  assert.equal((await guard.check({ ...attempt, email: 'fresh@example.com' })).locked, true);
});

test('the same email on two sites is two accounts', async () => {
  resetMemoryForTests();
  const guard = createLoginGuard(fakeStore());
  const a = { surface: 'admin.login', projectId: 'p1', email: 'x@example.com', address: '2.2.2.2' };
  for (let i = 0; i < MAX_FAILURES; i += 1) await guard.recordFailure(a);
  assert.equal((await guard.check(a)).locked, true);
  assert.equal((await guard.check({ ...a, projectId: 'p2', address: '3.3.3.3' })).locked, false);
});

test('a broken database falls back to this server\'s own count', async () => {
  resetMemoryForTests();
  const broken = { read: async () => { throw new Error('down'); }, add: async () => { throw new Error('down'); } };
  const guard = createLoginGuard(broken);
  for (let i = 0; i < MAX_FAILURES; i += 1) await guard.recordFailure(attempt);
  assert.equal((await guard.check(attempt)).locked, true);
});

test('the sign-in routes ask the guard and the site sign-in binds the project to the host', () => {
  const fs = require('node:fs');
  const auth = fs.readFileSync(require.resolve('../../routes/auth.js'), 'utf8');
  const admin = fs.readFileSync(require.resolve('../../routes/projectAdmin.js'), 'utf8');
  assert.match(auth, /loginGuard\.check\(attempt\)[\s\S]*authenticateUser\(/);
  const login = admin.slice(admin.indexOf("'/api/admin/auth/login'"), admin.indexOf("'/api/admin/auth/me'"));
  assert.match(login, /resolvePublicProjectForRequest[\s\S]*loginGuard\.check[\s\S]*authenticateAdminUser/);
});
