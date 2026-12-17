'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const WebSocket = require('ws');

/**
 * Outreach wizard 3/19 (86bcrmbb4) — the door keeper on the Mini.
 *
 * TWO KINDS OF TEST, ON PURPOSE. Most of these drive the real request handling
 * — real HTTP, real WebSocket — against a FAKE Chrome and a fake clock, which
 * is how the pass rules and the 3-minute idle close are proved without waiting
 * three minutes. The last block starts the REAL Chrome on this machine, because
 * two acceptance criteria are about what Chrome itself does: whether it calls
 * itself automated (`navigator.webdriver`), and whether a password typed
 * through the window ends up anywhere it should not.
 *
 * The `navigator.webdriver` one is KNOWN-FAILING on current Chrome and is
 * marked as a TODO, by Dane's decision — see the note above it.
 *
 * Those real-Chrome tests run only on a Mac with Chrome installed — the Mini,
 * where the door keeper lives. CI's Linux runner has no screen for a visible
 * Chrome, and the door keeper never runs a hidden one (a hidden Chrome reports
 * itself as automated, which is what Google refuses). They SKIP THERE BY NAME;
 * on a Mac with no Chrome, the first real-Chrome test FAILS rather than skip,
 * because a reading not taken on the machine that matters is not a pass.
 */

const door = require('../../workers/browser-door/door.js');
const chrome = require('../../workers/browser-door/chrome.js');
const { createDoor, HOST, parseAttach } = require('../../workers/browser-door/server.js');

const SECRET = 'test-secret-'.padEnd(40, 'x');
const MARKER = 'Marker-Pw-7f3K9qZ!';

function newPass() {
  return crypto.randomBytes(32).toString('hex');
}

/** Hand-driven timers: nothing fires until the test advances the clock. */
function fakeClock(start = 1_000_000) {
  let now = start;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = until;
    },
  };
}

/** A stand-in Chrome that records what the door keeper asked of it. */
function fakeBrowserFactory() {
  const opened = [];
  const openBrowser = async (target) => {
    const listeners = new Set();
    const calls = [];
    const cdpCalls = [];
    const handle = {
      target,
      calls,
      cdpCalls,
      cookies: [],
      closed: false,
      sessionId: 'S1',
      targetId: 'T1',
      /** Something Chrome says by itself. */
      emit: (msg) => { for (const fn of [...listeners]) fn(msg); },
      cdp: {
        send: async (method, params, sessionId) => {
          cdpCalls.push({ method, params, sessionId });
          if (method === 'Storage.getCookies') {
            if (!handle.cookies) throw new Error('Chrome connection closed');
            return { cookies: handle.cookies };
          }
          return {};
        },
        on: (fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      },
      page: async (method, params) => {
        calls.push({ method, params });
        if (method === 'Page.navigate') {
          setImmediate(() => { for (const fn of [...listeners]) fn({ method: 'Page.loadEventFired', sessionId: 'S1', params: {} }); });
        }
        return {};
      },
      async close() {
        handle.closed = true;
      },
      emitFrame(n) {
        for (const fn of listeners) {
          fn({ method: 'Page.screencastFrame', sessionId: 'S1', params: { sessionId: n, data: `frame-${n}`, metadata: {} } });
        }
      },
    };
    opened.push(handle);
    return handle;
  };
  return { opened, openBrowser };
}

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function signedOpen(port, payload, { secret = SECRET, timestamp = Date.now() } = {}) {
  const body = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: HOST,
      port,
      path: '/open',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-door-timestamp': String(timestamp),
        'x-door-signature': door.signOpen(secret, String(timestamp), body),
      },
    }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

/** Connect a viewer, send the hello, and collect everything the door keeper sends. */
function viewer(port, hello) {
  const ws = new WebSocket(`ws://${HOST}:${port}/live`);
  const received = [];
  const waiters = [];
  ws.on('message', (data) => {
    const msg = JSON.parse(String(data));
    received.push(msg);
    for (const w of waiters.splice(0)) w();
  });
  ws.on('close', () => { for (const w of waiters.splice(0)) w(); });
  const opened = new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  return {
    ws,
    received,
    async ready() {
      await opened;
      if (hello) ws.send(JSON.stringify(hello));
    },
    send(msg) {
      ws.send(JSON.stringify(msg));
    },
    async waitFor(pred, ms = 5000) {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const hit = received.find(pred);
        if (hit) return hit;
        await new Promise((resolve) => {
          waiters.push(resolve);
          setTimeout(resolve, 50);
        });
      }
      throw new Error(`timed out waiting; got ${JSON.stringify(received.map((m) => m.type))}`);
    },
  };
}

async function settle(ms = 30) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

// ── The pass ────────────────────────────────────────────────────────────────

test('a pass works once, and a second use of the same pass is refused', () => {
  const book = new door.PassBook();
  const pass = newPass();
  assert.equal(book.issue({ pass, projectId: 'projA', site: 'youtube' }).ok, true);
  assert.deepEqual(book.consume(pass), { ok: true, projectId: 'projA', site: 'youtube' });
  assert.deepEqual(book.consume(pass), { ok: false, reason: 'unknown' });
});

test('a pass dies 60 seconds after it was issued, and a late one is spent rather than left to retry', () => {
  const clock = fakeClock();
  const book = new door.PassBook({ now: clock.now });
  const pass = newPass();
  book.issue({ pass, projectId: 'projA', site: 'youtube' });
  clock.advance(60_001);
  assert.deepEqual(book.consume(pass), { ok: false, reason: 'expired' });
  assert.equal(book.size, 0);
});

test('a pass is kept only as its hash', () => {
  const book = new door.PassBook();
  const pass = newPass();
  book.issue({ pass, projectId: 'projA', site: 'youtube' });
  assert.ok(![...book.entries.keys()].includes(pass));
  assert.ok(book.entries.has(door.hashPass(pass)));
});

test('a short pass, an unknown site or a malformed project id is refused at issue', () => {
  const book = new door.PassBook();
  assert.equal(book.issue({ pass: 'short', projectId: 'projA', site: 'youtube' }).ok, false);
  assert.equal(book.issue({ pass: newPass(), projectId: 'projA', site: 'myspace' }).ok, false);
  assert.equal(book.issue({ pass: newPass(), projectId: '../projB', site: 'youtube' }).ok, false);
});

test('a profile folder is named by project id and cannot climb out of the profiles folder', () => {
  const root = '/tmp/profiles';
  assert.equal(door.profileDirFor('projA', root), path.resolve(root, 'projA'));
  for (const bad of ['../projB', 'projA/../projB', 'a/b', '', '.', '..', 'x'.repeat(65)]) {
    assert.throws(() => door.profileDirFor(bad, root), /not a project id/, bad);
  }
});

// ── The signed "open" ───────────────────────────────────────────────────────

test('only a correctly signed, current "open" registers a pass', async (t) => {
  const fake = fakeBrowserFactory();
  const d = createDoor({ secret: SECRET, openBrowser: fake.openBrowser, profilesRoot: tmpDir('door-') });
  const { port } = await d.listen(0);
  t.after(() => d.close());

  const payload = { pass: newPass(), project_id: 'projA', site: 'youtube' };
  assert.equal((await signedOpen(port, payload, { secret: 'wrong-secret' })).status, 401);
  assert.equal((await signedOpen(port, payload, { timestamp: Date.now() - 120_000 })).status, 401);
  assert.equal(d.passes.size, 0);
  assert.equal((await signedOpen(port, payload)).status, 200);
  assert.equal(d.passes.size, 1);
});

test('the door keeper listens on 127.0.0.1 only, and answers nothing but /open and /live', async (t) => {
  const d = createDoor({ secret: SECRET, openBrowser: fakeBrowserFactory().openBrowser });
  const address = await d.listen(0);
  t.after(() => d.close());
  assert.equal(address.address, '127.0.0.1');
  const res = await fetch(`http://${HOST}:${address.port}/health`);
  assert.equal(res.status, 404);
  const getOpen = await fetch(`http://${HOST}:${address.port}/open`);
  assert.equal(getOpen.status, 404);
});

test('the door keeper refuses to start without a shared secret', () => {
  assert.throws(() => createDoor({ secret: '' }), /BROWSER_DOOR_SECRET is required/);
});

test('BROWSER_DOOR_ATTACH names project ids and ports, and nothing else', () => {
  assert.deepEqual([...parseAttach('projA=18800, projB=9222')], [['projA', 18800], ['projB', 9222]]);
  assert.equal(parseAttach('').size, 0);
  assert.throws(() => parseAttach('../x=18800'), /not <project-id>=<port>/);
  assert.throws(() => parseAttach('projA=abc'), /not <project-id>=<port>/);
});

// ── Keeping clients apart ───────────────────────────────────────────────────

test('a pass for project A cannot reach project B — whatever the viewer sends', async (t) => {
  const fake = fakeBrowserFactory();
  const root = tmpDir('door-');
  const d = createDoor({ secret: SECRET, openBrowser: fake.openBrowser, profilesRoot: root });
  const { port } = await d.listen(0);
  t.after(() => d.close());

  const passA = newPass();
  await signedOpen(port, { pass: passA, project_id: 'projA', site: 'youtube' });
  // The viewer tries to steer: a project field in the hello, and a project in the URL.
  const v = viewer(port, { type: 'hello', pass: passA, project_id: 'projB', projectId: 'projB' });
  await v.ready();
  await settle(100);
  assert.equal(fake.opened.length, 1);
  assert.equal(fake.opened[0].target.profileDir, path.join(root, 'projA'));
  assert.ok(!fs.existsSync(path.join(root, 'projB')), 'nothing was created for project B');

  // The same pass, presented again for B, opens nothing.
  const again = viewer(port, { type: 'hello', pass: passA });
  await again.ready();
  const closed = await again.waitFor((m) => m.type === 'closed');
  assert.equal(closed.reason, 'refused');
  assert.equal(fake.opened.length, 1);
});

test('a pass that was never issued, or no hello at all, opens nothing', async (t) => {
  const fake = fakeBrowserFactory();
  const d = createDoor({ secret: SECRET, openBrowser: fake.openBrowser, profilesRoot: tmpDir('door-') });
  const { port } = await d.listen(0);
  t.after(() => d.close());

  const v = viewer(port, { type: 'hello', pass: newPass() });
  await v.ready();
  assert.equal((await v.waitFor((m) => m.type === 'closed')).reason, 'refused');
  const w = viewer(port, { type: 'mouse', action: 'down', x: 1, y: 1 });
  await w.ready();
  assert.equal((await w.waitFor((m) => m.type === 'closed')).reason, 'refused');
  assert.equal(fake.opened.length, 0);
  assert.ok(!v.received.some((m) => m.type === 'frame'));
});

test('a second window on a project already open is refused, and another project is unaffected', async (t) => {
  const fake = fakeBrowserFactory();
  const root = tmpDir('door-');
  const d = createDoor({ secret: SECRET, openBrowser: fake.openBrowser, profilesRoot: root });
  const { port } = await d.listen(0);
  t.after(() => d.close());

  const [p1, p2, p3] = [newPass(), newPass(), newPass()];
  await signedOpen(port, { pass: p1, project_id: 'projA', site: 'youtube' });
  await signedOpen(port, { pass: p2, project_id: 'projA', site: 'youtube' });
  await signedOpen(port, { pass: p3, project_id: 'projB', site: 'substack' });
  const a = viewer(port, { type: 'hello', pass: p1 });
  await a.ready();
  await settle(100);
  const a2 = viewer(port, { type: 'hello', pass: p2 });
  await a2.ready();
  assert.equal((await a2.waitFor((m) => m.type === 'closed')).reason, 'already-open');
  const b = viewer(port, { type: 'hello', pass: p3 });
  await b.ready();
  await settle(100);
  assert.deepEqual(fake.opened.map((h) => path.basename(h.target.profileDir)), ['projA', 'projB']);
});

test('an attached project opens a tab in the Chrome already running, never a new profile', async (t) => {
  const fake = fakeBrowserFactory();
  const root = tmpDir('door-');
  const d = createDoor({ secret: SECRET, openBrowser: fake.openBrowser, profilesRoot: root, attach: new Map([['dane', 18800]]) });
  const { port } = await d.listen(0);
  t.after(() => d.close());
  const pass = newPass();
  await signedOpen(port, { pass, project_id: 'dane', site: 'youtube' });
  const v = viewer(port, { type: 'hello', pass });
  await v.ready();
  await settle(100);
  assert.deepEqual(fake.opened[0].target, { kind: 'attach', port: 18800 });
  assert.ok(!fs.existsSync(path.join(root, 'dane')));
});

// ── Input relay ─────────────────────────────────────────────────────────────

test('viewer input becomes Chrome input; anything malformed is dropped and counted', () => {
  assert.deepEqual(door.toCdpInput({ type: 'mouse', action: 'down', x: 10, y: 20 }), {
    kind: 'mouse',
    method: 'Input.dispatchMouseEvent',
    params: { type: 'mousePressed', x: 10, y: 20, button: 'left', clickCount: 1, modifiers: 0 },
  });
  assert.equal(door.toCdpInput({ type: 'key', action: 'down', key: 'a', text: 'a' }).params.text, 'a');
  assert.equal(door.toCdpInput({ type: 'key', action: 'up', key: 'a', text: 'a' }).params.text, undefined);
  assert.deepEqual(door.toCdpInput({ type: 'paste', text: 'hi' }).params, { text: 'hi' });
  for (const bad of [null, 'x', {}, { type: 'mouse', action: 'teleport' }, { type: 'key', action: 'down' },
    { type: 'paste', text: '' }, { type: 'paste', text: 'x'.repeat(5000) }, { type: 'Runtime.evaluate' },
    { type: 'key', action: 'down', key: 'x'.repeat(40) }]) {
    assert.equal(door.toCdpInput(bad), null, JSON.stringify(bad).slice(0, 60));
  }
});

test('the relay sends only input commands to Chrome, and the log records counts, never what was typed', async (t) => {
  const fake = fakeBrowserFactory();
  const logLines = [];
  const d = createDoor({
    secret: SECRET,
    openBrowser: fake.openBrowser,
    profilesRoot: tmpDir('door-'),
    log: (event, fields) => logLines.push(JSON.stringify({ event, ...fields })),
  });
  const { port } = await d.listen(0);
  t.after(() => d.close());
  const pass = newPass();
  await signedOpen(port, { pass, project_id: 'projA', site: 'youtube' });
  const v = viewer(port, { type: 'hello', pass });
  await v.ready();
  await settle(100);
  for (const ch of MARKER) {
    v.send({ type: 'key', action: 'down', key: ch, text: ch });
    v.send({ type: 'key', action: 'up', key: ch });
  }
  v.send({ type: 'paste', text: MARKER });
  v.send({ type: 'mouse', action: 'down', x: 5, y: 5 });
  v.send({ type: 'Runtime.evaluate', expression: 'document.cookie' });
  await settle(100);
  v.ws.close();
  await settle(100);

  const methods = new Set(fake.opened[0].calls.map((c) => c.method));
  assert.deepEqual([...methods].sort(), ['Input.dispatchKeyEvent', 'Input.dispatchMouseEvent', 'Input.insertText',
    'Page.enable', 'Page.navigate', 'Page.startScreencast']);
  const all = logLines.join('\n');
  assert.ok(!all.includes(MARKER), 'the marker reached the log');
  assert.ok(!all.includes('Marker'), 'part of the marker reached the log');
  const closed = JSON.parse(logLines.find((l) => l.includes('window-closed')));
  assert.deepEqual(closed.inputs, { mouse: 1, key: MARKER.length * 2, paste: 1, rejected: 1 });
  assert.equal(closed.reason, 'finished');
  assert.equal(fake.opened[0].closed, true);
});

// ── Where a window may go, how many there are, and what is left behind (SC-1098) ──

test('a window may go to the sign-in sites, and nowhere else', () => {
  for (const url of ['https://accounts.google.com/ServiceLogin', 'https://accounts.google.co.uk/accounts/SetSID', 'https://www.youtube.com/',
    'https://substack.com/sign-in', 'https://www.reddit.com/login/', 'https://appleid.apple.com/auth/authorize',
    ...Object.values(door.SITES)]) {
    assert.equal(door.checkAddress(url), null, url);
  }
  for (const url of ['https://example.com/', 'https://notreddit.com/', 'https://reddit.com.example.com/', 'https://accounts.google.com@example.com/',
    'https://accounts.google.evil/', 'https://sites.google.com/view/x', 'http://www.reddit.com/', 'file:///etc/hosts', 'chrome://version',
    'data:text/html,x', 'not an address']) {
    assert.equal(door.checkAddress(url)?.why, 'off-list', url);
  }
});

test('nothing in a window, embedded pages included, may reach a private address however it is written', () => {
  for (const host of ['127.0.0.1', '127.0.0.1:4180', '2130706433', '0x7f.1', '0.0.0.0', '10.0.0.4', '172.16.9.1', '192.168.1.20', '169.254.169.254',
    '100.108.7.116', '[::1]', '[::ffff:127.0.0.1]', '[fe80::1]', '[fd7a:115c:a1e0::1]', 'localhost', 'x.localhost', 'mac-mini.local', 'mini',
    'mini.example.ts.net', 'localhost.']) {
    for (const mainFrame of [true, false]) {
      assert.equal(door.checkAddress(`http://${host}/`, { mainFrame })?.why, 'private', `${host} mainFrame=${mainFrame}`);
    }
  }
  // A "prove you are human" puzzle is embedded from its own public address.
  assert.equal(door.checkAddress('https://newassets.hcaptcha.com/x', { mainFrame: false }), null);
});

test('a gesture that would open a tab nobody can see never reaches Chrome as one', () => {
  assert.equal(door.toCdpInput({ type: 'mouse', action: 'down', x: 1, y: 1, button: 'middle' }), null);
  for (const modifiers of [2, 4, 8]) {
    assert.equal(door.toCdpInput({ type: 'mouse', action: 'down', x: 1, y: 1, modifiers }).params.modifiers, 0);
    for (const enter of [{ key: 'Enter' }, { key: 'x', code: 'NumpadEnter' }, { key: 'x', keyCode: 13 }, { key: 'x', text: '\r' }]) {
      assert.equal(door.toCdpInput({ type: 'key', action: 'down', modifiers, ...enter }).params.modifiers, 0, JSON.stringify(enter));
    }
  }
  assert.equal(door.toCdpInput({ type: 'key', action: 'down', key: 'a', modifiers: 4 }).params.modifiers, 4, 'select-all still works');
});

async function openFake(t, { projectId = 'projA', root = tmpDir('door-'), ...options } = {}) {
  const fake = fakeBrowserFactory();
  const lines = [];
  const d = createDoor({ secret: SECRET, openBrowser: fake.openBrowser, profilesRoot: root, log: (event, f) => lines.push({ event, ...f }), ...options });
  const { port } = await d.listen(0);
  t.after(() => d.close());
  async function open(id = projectId) {
    const pass = newPass();
    await signedOpen(port, { pass, project_id: id, site: 'reddit' });
    const v = viewer(port, { type: 'hello', pass });
    await v.ready();
    await settle(100);
    return v;
  }
  return { d, fake, lines, root, open };
}

test('the fence is up before the first page is asked for', async (t) => {
  const { fake, open } = await openFake(t);
  await open();
  const b = fake.opened[0];
  const order = b.cdpCalls.map((c) => `${c.method}${c.sessionId ? ' tab' : ' browser'}`);
  assert.deepEqual(order.slice(0, 3), ['Fetch.enable tab', 'Target.setAutoAttach tab', 'Target.setAutoAttach browser']);
  assert.ok(b.calls.some((c) => c.method === 'Page.navigate'));
});

test('a fence that cannot be put up closes the window before any page is loaded', async (t) => {
  const fake = fakeBrowserFactory();
  const openBrowser = async (target) => {
    const b = await fake.openBrowser(target);
    b.cdp.send = async (method) => { if (method === 'Fetch.enable') throw new Error('refused'); return { cookies: [] }; };
    return b;
  };
  const { open } = await openFake(t, { openBrowser });
  const v = await open();
  assert.equal((await v.waitFor((m) => m.type === 'closed')).reason, 'error');
  assert.ok(!fake.opened[0].calls.some((c) => c.method === 'Page.navigate'));
});

test('a refused page is answered inside Chrome, said in the window, and logged by host only', async (t) => {
  const { fake, lines, open } = await openFake(t);
  await open();
  const b = fake.opened[0];
  const ask = (url, frameId = 'T1') => b.emit({
    method: 'Fetch.requestPaused', sessionId: 'S1', params: { requestId: url, frameId, request: { url } },
  });
  ask('https://www.reddit.com/login/');
  ask('http://127.0.0.1:4180/tickets?code=SECRETCODE');
  ask('http://192.168.1.20/', 'a-frame-inside');
  ask('https://puzzle.example/', 'a-frame-inside');
  await settle();
  const answers = b.cdpCalls.filter((c) => /^Fetch\.(continue|fulfill)/.test(c.method)).map((c) => `${c.method} ${c.params.requestId}`);
  assert.deepEqual(answers, [
    'Fetch.continueRequest https://www.reddit.com/login/',
    'Fetch.fulfillRequest http://127.0.0.1:4180/tickets?code=SECRETCODE',
    'Fetch.fulfillRequest http://192.168.1.20/',
    'Fetch.continueRequest https://puzzle.example/',
  ]);
  const page = Buffer.from(b.cdpCalls.find((c) => c.method === 'Fetch.fulfillRequest').params.body, 'base64').toString();
  assert.match(page, /This page was not opened/);
  assert.match(page, /href="https:\/\/www\.reddit\.com\/login\/"/);
  assert.deepEqual(lines.filter((l) => l.event === 'page-blocked').map((l) => [l.why, l.host]), [['private', '127.0.0.1'], ['private', '192.168.1.20']]);
  assert.ok(!JSON.stringify(lines).includes('SECRETCODE'));
});

test('in a Chrome that is already running, only this window\'s own tabs are fenced and closed', async (t) => {
  const { fake, open } = await openFake(t, { projectId: 'dane', attach: new Map([['dane', 18800]]) });
  const v = await open();
  const b = fake.opened[0];
  const tab = (sessionId, targetId, openerId) => b.emit({
    method: 'Target.attachedToTarget', params: { sessionId, waitingForDebugger: true, targetInfo: { targetId, type: 'page', openerId } },
  });
  tab('S-theirs', 'T-theirs');
  tab('S-ours', 'T-ours', 'T1');
  await settle();
  const on = (sessionId) => b.cdpCalls.filter((c) => c.sessionId === sessionId).map((c) => c.method);
  assert.deepEqual(on('S-theirs'), ['Runtime.runIfWaitingForDebugger'], 'another tab is let go, not fenced');
  assert.deepEqual(on('S-ours'), ['Fetch.enable', 'Target.setAutoAttach', 'Runtime.runIfWaitingForDebugger'], 'fenced before it is let go');
  v.ws.close();
  await settle(100);
  assert.deepEqual(b.cdpCalls.filter((c) => c.method === 'Target.closeTarget').map((c) => c.params.targetId), ['T-ours']);
});

test('only so many windows open at once, across every project', async (t) => {
  const { fake, open } = await openFake(t, { maxWindows: 2 });
  const first = await open('projA');
  await open('projB');
  const third = await open('projC');
  const closed = await third.waitFor((m) => m.type === 'closed');
  assert.equal(closed.reason, 'too-many');
  assert.match(closed.message, /Too many/);
  assert.equal(fake.opened.length, 2);
  first.ws.close();
  await settle(100);
  await open('projC');
  assert.equal(fake.opened.length, 3, 'a closed window frees its place');
  assert.ok(door.MAX_WINDOWS >= 1 && door.MAX_WINDOWS <= 6);
});

test('a profile nobody signed in to is removed, and one holding a sign-in is kept', async (t) => {
  const { fake, root, open } = await openFake(t);
  const run = async (projectId, cookies) => {
    const v = await open(projectId);
    assert.ok(fs.existsSync(path.join(root, projectId)));
    fake.opened.at(-1).cookies = cookies;
    v.ws.close();
    await settle(150);
    return fs.existsSync(path.join(root, projectId));
  };
  const signedIn = [{ name: 'reddit_session', value: 'x', domain: '.reddit.com' }];
  const visitor = [{ name: 'loid', value: 'x', domain: '.reddit.com' }, { name: 'SID', value: 'x', domain: 'example.com' }];
  assert.equal(await run('projLeft', visitor), false, 'a visitor leaves nothing behind');
  assert.equal(await run('projKept', signedIn), true, 'a sign-in is kept');
  assert.equal(await run('projKept', []), true, 'a folder that was already there is never removed');
  assert.equal(await run('projUnread', null), true, 'cookies that cannot be read are not proof of no sign-in');
});

// ── The frame cap ───────────────────────────────────────────────────────────

test('pictures are capped at 15 a second, and the newest one is never lost', () => {
  const clock = fakeClock();
  const sent = [];
  const throttle = new door.FrameThrottle({ now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, send: (f) => sent.push(f) });
  for (let i = 0; i < 60; i += 1) { // one second of a moving page at 60 a second
    throttle.push(i);
    clock.advance(1000 / 60);
  }
  clock.advance(1000);
  assert.ok(sent.length <= 16 && sent.length >= 14, `sent ${sent.length}`);
  assert.equal(sent[sent.length - 1], 59, 'the last picture the page showed reached the viewer');
});

// ── The window closes itself ────────────────────────────────────────────────

test('the window closes after 3 minutes with no input, and input pushes that back', () => {
  const quiet = fakeClock();
  const quietCloses = [];
  new door.WindowClock({ setTimer: quiet.setTimer, clearTimer: quiet.clearTimer, onClose: (r) => quietCloses.push(r) });
  quiet.advance(door.IDLE_CLOSE_MS - 1);
  assert.deepEqual(quietCloses, [], 'not before 3 minutes');
  quiet.advance(1);
  assert.deepEqual(quietCloses, ['idle'], 'a window nobody touches closes at exactly 3 minutes');

  const clock = fakeClock();
  const closes = [];
  const c = new door.WindowClock({ setTimer: clock.setTimer, clearTimer: clock.clearTimer, onClose: (r) => closes.push(r) });
  clock.advance(2 * 60_000);
  c.touch();
  clock.advance(2 * 60_000);
  assert.deepEqual(closes, [], 'input at 2 minutes kept it open past 3');
  clock.advance(60_001);
  assert.deepEqual(closes, ['idle']);
  clock.advance(60 * 60_000);
  assert.deepEqual(closes, ['idle'], 'it closes once');
});

test('the window closes at 15 minutes however busy it is', () => {
  const clock = fakeClock();
  const closes = [];
  const c = new door.WindowClock({ setTimer: clock.setTimer, clearTimer: clock.clearTimer, onClose: (r) => closes.push(r) });
  for (let i = 0; i < 15 * 6; i += 1) {
    clock.advance(10_000);
    c.touch();
  }
  assert.deepEqual(closes, ['time-limit']);
});

test('an idle window really closes: the viewer is told why and the browser is shut', async (t) => {
  const clock = fakeClock(Date.now());
  const fake = fakeBrowserFactory();
  const logLines = [];
  const d = createDoor({
    secret: SECRET,
    openBrowser: fake.openBrowser,
    profilesRoot: tmpDir('door-'),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    log: (event, fields) => logLines.push({ event, ...fields }),
  });
  const { port } = await d.listen(0);
  t.after(() => d.close());
  const pass = newPass();
  await signedOpen(port, { pass, project_id: 'projA', site: 'youtube' });
  const v = viewer(port, { type: 'hello', pass });
  await v.ready();
  await settle(100);
  fake.opened[0].emitFrame(1);
  await v.waitFor((m) => m.type === 'frame');

  clock.advance(door.IDLE_CLOSE_MS - 1);
  await settle();
  assert.equal(fake.opened[0].closed, false, 'still open one millisecond before the idle limit');
  clock.advance(1);
  const closed = await v.waitFor((m) => m.type === 'closed');
  assert.equal(closed.reason, 'idle');
  assert.match(closed.message, /3 minutes/);
  await settle();
  assert.equal(fake.opened[0].closed, true);
  assert.equal(d.windows.size, 0);
  assert.equal(logLines.find((l) => l.event === 'window-closed').reason, 'idle');
});

// ── Chrome flags ────────────────────────────────────────────────────────────

test('Chrome is started with its control port on loopback and no flag that marks it automated', () => {
  const args = chrome.chromeArgs('/tmp/p');
  assert.ok(args.includes('--remote-debugging-port=0'));
  for (const flag of chrome.FORBIDDEN_FLAGS) {
    assert.ok(!args.some((a) => a === flag || a.startsWith(`${flag}=`)), flag);
  }
  const src = fs.readFileSync(path.join(__dirname, '../../workers/browser-door/chrome.js'), 'utf8')
    + fs.readFileSync(path.join(__dirname, '../../workers/browser-door/server.js'), 'utf8');
  assert.ok(!/require\(['"]playwright/.test(src), 'the door keeper must never use Playwright');
});

// ── A launch that fails ─────────────────────────────────────────────────────
// Review round 1: a Chrome the door keeper started and then could not take
// control of was left running — holding the project's signed-in profile with
// its control port on, past the 15-minute maximum, and blocking every later
// window for that project. A stand-in process plays Chrome here.

function standIn() {
  const kids = [];
  const spawnFn = () => {
    const kid = require('node:child_process').spawn('sleep', ['60'], { stdio: 'ignore' });
    kids.push(kid);
    return kid;
  };
  const gone = (kid) => kid.exitCode !== null || kid.signalCode !== null;
  return { kids, spawnFn, gone };
}

test('a Chrome that never reports its control port is stopped, not left running', async (t) => {
  const s = standIn();
  t.after(() => s.kids.forEach((k) => k.kill('SIGKILL')));
  await assert.rejects(
    chrome.openBrowser({ kind: 'launch', chromePath: 'stand-in', profileDir: tmpDir('door-fail-') }, { spawnFn: s.spawnFn, portTimeoutMs: 300 }),
    /did not report a control port/,
  );
  assert.equal(s.kids.length, 1);
  assert.ok(s.gone(s.kids[0]), 'the stand-in Chrome is still running after the failed launch');
});

test('a Chrome that refuses to open a tab is stopped, and its connection closed', async (t) => {
  const wss = new WebSocket.Server({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => wss.once('listening', resolve));
  let socketClosed = false;
  wss.on('connection', (ws) => {
    ws.on('close', () => {
      socketClosed = true;
    });
    ws.on('message', (data) => {
      const { id } = JSON.parse(String(data));
      ws.send(JSON.stringify({ id, error: { message: 'no tabs for you' } }));
    });
  });
  const s = standIn();
  t.after(() => {
    s.kids.forEach((k) => k.kill('SIGKILL'));
    for (const client of wss.clients) client.terminate();
    wss.close();
  });
  const profileDir = tmpDir('door-fail-');
  const spawnFn = (...args) => {
    const kid = s.spawnFn(...args);
    fs.writeFileSync(path.join(profileDir, 'DevToolsActivePort'), `${wss.address().port}\n/devtools/browser/stand-in\n`);
    return kid;
  };
  await assert.rejects(
    chrome.openBrowser({ kind: 'launch', chromePath: 'stand-in', profileDir }, { spawnFn, portTimeoutMs: 2000 }),
    /no tabs for you/,
  );
  assert.ok(s.gone(s.kids[0]), 'the stand-in Chrome is still running after the failed launch');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(socketClosed, 'the control connection was left open');
});

test('a socket error after connecting does not take the door keeper down', () => {
  const ws = new (require('node:events'))();
  const cdp = new chrome.Cdp(ws);
  assert.doesNotThrow(() => ws.emit('error', new Error('ECONNRESET')));
  assert.ok(cdp);
});

// Review round 2: a Chrome that cannot be started at all must not take the
// whole door keeper down, a shutdown mid-launch must stop the Chrome being
// launched, and a hung Chrome must not keep its project locked forever.

test('a Chrome that cannot be started is refused, and the door keeper keeps running', async () => {
  const dir = tmpDir('door-noexec-');
  const notRunnable = path.join(dir, 'Google Chrome');
  fs.writeFileSync(notRunnable, '#!/bin/sh\nsleep 60\n');
  fs.chmodSync(notRunnable, 0o644);
  await assert.rejects(
    chrome.openBrowser({ kind: 'launch', chromePath: notRunnable, profileDir: tmpDir('door-fail-') }, { portTimeoutMs: 5000 }),
    (err) => err.code === 'EACCES',
  );
  // Reaching this line at all is the proof: an unheard spawn 'error' exits the process.
  await settle(50);
  assert.ok(true);
});

test('shutting the door keeper down while a Chrome is starting stops that Chrome', { timeout: 15_000 }, async (t) => {
  const s = standIn();
  t.after(() => s.kids.forEach((k) => k.kill('SIGKILL')));
  const d = createDoor({
    secret: SECRET,
    profilesRoot: tmpDir('door-profiles-'),
    chromePath: 'stand-in',
    // The stand-in never reports a control port, so the launch is still waiting when close() comes.
    openBrowser: (target, opts) => chrome.openBrowser(target, { ...opts, spawnFn: s.spawnFn, portTimeoutMs: 10_000 }),
  });
  const { port } = await d.listen(0);
  const pass = newPass();
  assert.equal((await signedOpen(port, { pass, project_id: 'project-a', site: 'reddit' })).status, 200);
  const v = viewer(port, { type: 'hello', pass });
  await v.ready();
  const deadline = Date.now() + 5000;
  while (!s.kids.length && Date.now() < deadline) await settle(20);
  assert.equal(s.kids.length, 1, 'the launch never started');
  assert.ok(!s.gone(s.kids[0]));
  const started = Date.now();
  await d.close();
  assert.ok(s.gone(s.kids[0]), 'the stand-in Chrome is still running after the door keeper closed');
  assert.ok(Date.now() - started < 8000, 'close() waited out the whole launch instead of calling it off');
  assert.equal(d.windows.size, 0);
});

test('a viewer leaving mid-launch keeps the project closed until that Chrome has stopped', { timeout: 15_000 }, async (t) => {
  const s = standIn();
  const d = createDoor({
    secret: SECRET,
    profilesRoot: tmpDir('door-profiles-'),
    chromePath: 'stand-in',
    openBrowser: (target, opts) => chrome.openBrowser(target, { ...opts, spawnFn: s.spawnFn, portTimeoutMs: 10_000 }),
  });
  t.after(async () => {
    s.kids.forEach((k) => k.kill('SIGKILL'));
    await d.close();
  });
  const { port } = await d.listen(0);
  const pass = newPass();
  await signedOpen(port, { pass, project_id: 'project-a', site: 'reddit' });
  const v = viewer(port, { type: 'hello', pass });
  await v.ready();
  const deadline = Date.now() + 5000;
  while (!s.kids.length && Date.now() < deadline) await settle(20);
  assert.equal(s.kids.length, 1, 'the launch never started');
  v.ws.close();
  // While the project still counts as open its Chrome may still be running;
  // the moment the slot is free, it must not be.
  while (d.windows.size && Date.now() < deadline + 5000) await settle(5);
  assert.equal(d.windows.size, 0, 'the window was never released');
  assert.ok(s.gone(s.kids[0]), "the project's slot was freed while its Chrome was still running");
});

test('a Chrome that stops answering is still stopped when its window closes', { timeout: 10_000 }, async (t) => {
  // A control socket that accepts the launch, then never answers again.
  const wss = new WebSocket.Server({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => wss.once('listening', resolve));
  let answered = 0;
  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      const { id, method } = JSON.parse(String(data));
      if (method === 'Target.createTarget') ws.send(JSON.stringify({ id, result: { targetId: 'T1' } }));
      else if (method === 'Target.attachToTarget') ws.send(JSON.stringify({ id, result: { sessionId: 'S1' } }));
      else return;
      answered += 1;
    });
  });
  const s = standIn();
  t.after(() => {
    s.kids.forEach((k) => k.kill('SIGKILL'));
    for (const client of wss.clients) client.terminate();
    wss.close();
  });
  const profileDir = tmpDir('door-hung-');
  const spawnFn = (...args) => {
    const kid = s.spawnFn(...args);
    fs.writeFileSync(path.join(profileDir, 'DevToolsActivePort'), `${wss.address().port}\n/devtools/browser/stand-in\n`);
    return kid;
  };
  const browser = await chrome.openBrowser(
    { kind: 'launch', chromePath: 'stand-in', profileDir },
    { spawnFn, portTimeoutMs: 2000, closeTimeoutMs: 300, exitTimeoutMs: 300 },
  );
  assert.equal(answered, 2);
  await browser.close();
  assert.ok(s.gone(s.kids[0]), 'the hung Chrome was never killed');
});

// Review round 3: one bad message from anyone must not crash the door keeper,
// and a Chrome that hangs AFTER reporting its port must not lock its project.

test('a viewer sending a message over the size limit is cut off, and the door keeper keeps working', { timeout: 10_000 }, async (t) => {
  const fake = fakeBrowserFactory();
  const d = createDoor({ secret: SECRET, profilesRoot: tmpDir('door-profiles-'), openBrowser: fake.openBrowser });
  t.after(() => d.close());
  const { port } = await d.listen(0);
  // No pass at all: this is anyone who can reach the socket.
  const v = viewer(port);
  v.ws.on('error', () => {});
  await v.ready();
  const closed = new Promise((resolve) => v.ws.once('close', resolve));
  v.ws.send('x'.repeat(100 * 1024));
  await closed;
  assert.equal(v.ws.readyState, WebSocket.CLOSED);
  // Reaching here with the door keeper still answering is the proof: an
  // unheard socket 'error' ends the process.
  const pass = newPass();
  assert.equal((await signedOpen(port, { pass, project_id: 'project-a', site: 'reddit' })).status, 200);
  const w = viewer(port, { type: 'hello', pass });
  await w.ready();
  const deadline = Date.now() + 3000;
  while (!fake.opened.length && Date.now() < deadline) await settle(20);
  assert.equal(fake.opened.length, 1, 'a good pass no longer opens a window after the bad message');
});

/** A port that accepts a connection and never says a word — a hung Chrome. */
async function silentPort(t) {
  const sockets = new Set();
  const server = require('node:net').createServer((sock) => {
    sockets.add(sock);
    sock.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    for (const sock of sockets) sock.destroy();
    server.close();
  });
  return server.address().port;
}

test('a Chrome that hangs after reporting its port does not lock the project when the viewer leaves', { timeout: 15_000 }, async (t) => {
  const hungPort = await silentPort(t);
  const s = standIn();
  const d = createDoor({
    secret: SECRET,
    profilesRoot: tmpDir('door-profiles-'),
    chromePath: 'stand-in',
    // A long step limit, so it is the viewer leaving that has to release the wait.
    openBrowser: (target, opts) => chrome.openBrowser(target, {
      ...opts,
      portTimeoutMs: 5000,
      stepTimeoutMs: 60_000,
      spawnFn: (...args) => {
        const kid = s.spawnFn(...args);
        fs.writeFileSync(path.join(target.profileDir, 'DevToolsActivePort'), `${hungPort}\n/devtools/browser/stand-in\n`);
        return kid;
      },
    }),
  });
  t.after(() => s.kids.forEach((k) => k.kill('SIGKILL')));
  const { port } = await d.listen(0);
  const pass = newPass();
  await signedOpen(port, { pass, project_id: 'project-a', site: 'reddit' });
  const v = viewer(port, { type: 'hello', pass });
  await v.ready();
  const deadline = Date.now() + 5000;
  while (!s.kids.length && Date.now() < deadline) await settle(20);
  assert.equal(s.kids.length, 1, 'the launch never started');
  await settle(300); // now waiting on the silent connection
  v.ws.close();
  const released = Date.now() + 4000;
  while (d.windows.size && Date.now() < released) await settle(20);
  assert.equal(d.windows.size, 0, 'the project still counts as open with its Chrome hung');
  assert.ok(s.gone(s.kids[0]), 'the hung Chrome is still running');
  const started = Date.now();
  await d.close();
  assert.ok(Date.now() - started < 2000, 'shutting down still waited on the hung Chrome');
});

test('a Chrome that hangs after reporting its port is given up on, stopped, and the viewer told', { timeout: 15_000 }, async (t) => {
  const hungPort = await silentPort(t);
  const s = standIn();
  const d = createDoor({
    secret: SECRET,
    profilesRoot: tmpDir('door-profiles-'),
    chromePath: 'stand-in',
    openBrowser: (target, opts) => chrome.openBrowser(target, {
      ...opts,
      portTimeoutMs: 5000,
      stepTimeoutMs: 500,
      spawnFn: (...args) => {
        const kid = s.spawnFn(...args);
        fs.writeFileSync(path.join(target.profileDir, 'DevToolsActivePort'), `${hungPort}\n/devtools/browser/stand-in\n`);
        return kid;
      },
    }),
  });
  t.after(async () => {
    s.kids.forEach((k) => k.kill('SIGKILL'));
    await d.close();
  });
  const { port } = await d.listen(0);
  const pass = newPass();
  await signedOpen(port, { pass, project_id: 'project-a', site: 'reddit' });
  const v = viewer(port, { type: 'hello', pass });
  await v.ready();
  const bye = await v.waitFor((m) => m.type === 'closed', 5000);
  assert.equal(bye.reason, 'error');
  const released = Date.now() + 4000;
  while (d.windows.size && Date.now() < released) await settle(20);
  assert.equal(d.windows.size, 0);
  assert.ok(s.gone(s.kids[0]), 'the hung Chrome is still running');
});

test('a Chrome that connects but never opens a tab is given up on and stopped', { timeout: 10_000 }, async (t) => {
  const wss = new WebSocket.Server({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => wss.once('listening', resolve));
  t.after(() => {
    for (const client of wss.clients) client.terminate();
    wss.close();
  });
  const s = standIn();
  t.after(() => s.kids.forEach((k) => k.kill('SIGKILL')));
  const profileDir = tmpDir('door-hung-');
  const spawnFn = (...args) => {
    const kid = s.spawnFn(...args);
    fs.writeFileSync(path.join(profileDir, 'DevToolsActivePort'), `${wss.address().port}\n/devtools/browser/stand-in\n`);
    return kid;
  };
  await assert.rejects(
    chrome.openBrowser({ kind: 'launch', chromePath: 'stand-in', profileDir }, { spawnFn, portTimeoutMs: 2000, stepTimeoutMs: 300 }),
    /Target\.createTarget got no answer/,
  );
  assert.ok(s.gone(s.kids[0]), 'the hung Chrome is still running');
});

test('an attached Chrome that never answers is given up on', { timeout: 10_000 }, async (t) => {
  const hungPort = await silentPort(t);
  const started = Date.now();
  await assert.rejects(chrome.openBrowser({ kind: 'attach', port: hungPort }, { stepTimeoutMs: 300 }));
  assert.ok(Date.now() - started < 3000, 'the attach waited far past its limit');
});

test('a Chrome that hangs while the page is being set up closes the window with "could not be opened"', { timeout: 10_000 }, async (t) => {
  const fake = fakeBrowserFactory();
  const hanging = async (target, opts) => {
    const handle = await fake.openBrowser(target, opts);
    const page = handle.page;
    handle.page = (method, params) => (method === 'Page.enable' ? new Promise(() => {}) : page(method, params));
    return handle;
  };
  const d = createDoor({ secret: SECRET, profilesRoot: tmpDir('door-profiles-'), openBrowser: hanging, pageStepTimeoutMs: 300 });
  t.after(() => d.close());
  const { port } = await d.listen(0);
  const pass = newPass();
  await signedOpen(port, { pass, project_id: 'project-a', site: 'reddit' });
  const v = viewer(port, { type: 'hello', pass });
  await v.ready();
  const bye = await v.waitFor((m) => m.type === 'closed', 3000);
  assert.equal(bye.reason, 'error');
  assert.ok(fake.opened[0].closed, 'the browser was not shut');
});

// ── The REAL Chrome ─────────────────────────────────────────────────────────

const CHROME = chrome.findChrome();
const REAL = process.platform === 'darwin';
const realSkip = !REAL ? 'needs a Mac with a screen (the Mini) — Linux CI cannot run a visible Chrome' : false;

test('Chrome is installed on this Mac, or the real-Chrome proof below is not being taken', { skip: realSkip }, () => {
  if (process.env.BROWSER_DOOR_ALLOW_NO_CHROME === '1') return;
  assert.ok(CHROME, 'No Google Chrome found. Install it, set BROWSER_DOOR_CHROME, or set '
    + 'BROWSER_DOOR_ALLOW_NO_CHROME=1 to say out loud that this machine is not taking the reading.');
});

const chromeSkip = realSkip || (!CHROME && 'Chrome is not installed');

// KNOWN-FAILING, by Dane's decision (option B on ticket 86bcrmbb4, 2026-10-26).
// The plan measured `false` in October. On the Mini's Chrome 156 just switching
// on the remote-control port makes it `true`, with nothing connected. The only
// fix found is a flag that HIDES the signal from sites, and Dane chose to leave
// Chrome honest and let slice 5 find out whether Google refuses a real sign-in.
// So this still runs and still reports what it reads, but as a TODO: a `true`
// is expected and does not fail the suite. If it ever reads `false` again, the
// TODO line says so and this marker can come off.
const WEBDRIVER_KNOWN_FAILING = 'known-failing: Chrome 156 reports navigator.webdriver=true whenever its '
  + 'remote-control port is on; Dane chose to leave Chrome honest (86bcrmbb4, option B) — slice 5 tests Google';

test('the Chrome the door keeper opens does not call itself automated (navigator.webdriver is false)', { skip: chromeSkip, todo: WEBDRIVER_KNOWN_FAILING, timeout: 60_000 }, async () => {
  const profileDir = tmpDir('door-chrome-');
  const b = await chrome.openBrowser({ kind: 'launch', chromePath: CHROME, profileDir });
  try {
    const r = await b.page('Runtime.evaluate', { expression: 'navigator.webdriver', returnByValue: true });
    assert.equal(r.result.value, false);
  } finally {
    await b.close();
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
});

test('a marker password typed through the window reaches the page, and no log and no saved-password list', { skip: chromeSkip, timeout: 120_000 }, async (t) => {
  // A local sign-in page that records what it was sent, so the test can prove
  // the keys really arrived — a marker that is absent because it was never
  // typed would make the rest of this test meaningless.
  const received = [];
  const site = http.createServer((req, res) => {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        received.push(new URLSearchParams(body).get('password'));
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<h1>Signed in</h1>');
      });
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<form method="post" action="/"><input name="username" value="test-user" autocomplete="username">'
      + '<input id="pw" name="password" type="password" autocomplete="current-password" autofocus>'
      + '<button>Sign in</button></form>');
  });
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  const siteUrl = `http://127.0.0.1:${site.address().port}/`;

  const root = tmpDir('door-real-');
  const logFile = path.join(root, 'logs', 'browser-door.log');
  const d = createDoor({
    secret: SECRET,
    chromePath: CHROME,
    profilesRoot: path.join(root, 'browsers'),
    sites: { test: siteUrl },
    checkAddress: () => null, // the stand-in sign-in page is on this machine; the fence has its own test below
    log: door.createLogger({ file: logFile, echo: false }),
  });
  const { port } = await d.listen(0);
  t.after(async () => {
    await d.close();
    site.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  // Already there, so the window leaves it behind for the search at the end.
  fs.mkdirSync(path.join(root, 'browsers', 'projMarker'), { recursive: true });
  const pass = newPass();
  assert.equal((await signedOpen(port, { pass, project_id: 'projMarker', site: 'test' })).status, 200);
  const v = viewer(port, { type: 'hello', pass });
  await v.ready();
  const frame = await v.waitFor((m) => m.type === 'frame', 30_000);
  assert.ok(frame.data.length > 100, 'a real picture arrived');
  if (process.env.BROWSER_DOOR_FRAME_OUT) fs.writeFileSync(process.env.BROWSER_DOOR_FRAME_OUT, Buffer.from(frame.data, 'base64'));

  // Click the password field (it is also autofocused), type half, paste the rest, press Enter.
  const half = Math.floor(MARKER.length / 2);
  for (const ch of MARKER.slice(0, half)) {
    v.send({ type: 'key', action: 'down', key: ch, text: ch });
    v.send({ type: 'key', action: 'up', key: ch });
  }
  v.send({ type: 'paste', text: MARKER.slice(half) });
  await settle(300);
  v.send({ type: 'key', action: 'down', key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' });
  v.send({ type: 'key', action: 'up', key: 'Enter', code: 'Enter', keyCode: 13 });
  const deadline = Date.now() + 15_000;
  while (!received.length && Date.now() < deadline) await settle(100);
  assert.deepEqual(received, [MARKER], 'the marker typed through the window reached the page');

  await settle(1500); // give Chrome its moment to offer to save the password, if it were going to
  v.ws.close();
  while (d.windows.size && Date.now() < deadline + 15_000) await settle(100);
  assert.equal(d.windows.size, 0, 'the window closed and Chrome was shut');

  const log = fs.readFileSync(logFile, 'utf8');
  assert.match(log, /window-closed/);
  assert.ok(!log.includes(MARKER) && !log.includes(MARKER.slice(0, half)) && !log.includes(MARKER.slice(half)),
    'the marker reached the door keeper log');

  const profileDir = path.join(root, 'browsers', 'projMarker');
  const prefs = JSON.parse(fs.readFileSync(path.join(profileDir, 'Default', 'Preferences'), 'utf8'));
  assert.equal(prefs.credentials_enable_service, false, 'Chrome was told not to offer to save passwords');
  const loginData = path.join(profileDir, 'Default', 'Login Data');
  if (fs.existsSync(loginData)) {
    const q = spawnSync('sqlite3', [loginData, 'SELECT COUNT(*) FROM logins;'], { encoding: 'utf8' });
    assert.equal(q.status, 0, `could not read the saved-password list: ${q.stderr}`);
    assert.equal(q.stdout.trim(), '0', 'Chrome saved a password');
  }
  // And nowhere else in the profile in plain text either.
  const stack = [profileDir];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(p);
      else if (entry.isFile() && fs.statSync(p).size < 50 * 1024 * 1024) {
        assert.ok(!fs.readFileSync(p).includes(MARKER), `the marker is stored in ${path.relative(profileDir, p)}`);
      }
    }
  }
});

test('real Chrome: no redirect, link, new tab, pop-up or embedded page in a window reaches a refused address', { skip: chromeSkip, timeout: 120_000 }, async (t) => {
  // `localhost` stands in for a sign-in site and `127.0.0.1` for everything else,
  // so one small server can say exactly which refused addresses were asked for.
  const asked = [];
  const site = http.createServer((req, res) => {
    const refused = `http://127.0.0.1:${site.address().port}`;
    asked.push(`${req.headers.host.split(':')[0]}${req.url}`);
    if (req.url === '/redirect') {
      res.writeHead(302, { location: `${refused}/by-redirect` });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    const link = (top, href, extra = '') => `<a href="${href}" ${extra} style="position:absolute;left:0;top:${top}px;width:300px;height:40px;background:#ccc">x</a>`;
    res.end(link(0, `${refused}/new-tab`, 'target="_blank"') + link(50, `${refused}/command-click`)
      + link(100, '#', `onclick="window.open('${refused}/pop-up');return false"`)
      + link(150, '/allowed-tab', 'target="_blank"') + link(200, '/redirect') + `<iframe src="${refused}/embedded" style="position:absolute;top:300px"></iframe>`);
  });
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  const start = `http://localhost:${site.address().port}/`;
  const root = tmpDir('door-fence-');
  const lines = [];
  const d = createDoor({
    secret: SECRET,
    chromePath: CHROME,
    profilesRoot: root,
    sites: { test: start },
    checkAddress: (url) => (new URL(url).hostname === 'localhost' ? null : { why: 'off-list', host: new URL(url).hostname }),
    log: (event, fields) => lines.push({ event, ...fields }),
  });
  const { port } = await d.listen(0);
  t.after(async () => {
    await d.close();
    site.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const pass = newPass();
  await signedOpen(port, { pass, project_id: 'projFence', site: 'test' });
  const v = viewer(port, { type: 'hello', pass });
  await v.ready();
  await v.waitFor((m) => m.type === 'frame', 30_000);
  const click = async (y, extra = {}) => {
    v.send({ type: 'mouse', action: 'down', x: 20, y, ...extra });
    v.send({ type: 'mouse', action: 'up', x: 20, y, ...extra });
    await settle(1200);
  };
  await click(20);
  await click(120);
  await click(170);
  await click(70, { button: 'middle' });
  assert.ok(asked.includes('localhost/allowed-tab'), `an allowed new tab still opens; asked for ${asked}`);
  const win = [...d.windows.values()][0];
  const seen = await win.browser.page('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true });
  assert.equal(seen.result.value, 'visible', 'a new tab left the window behind it, dead to clicks');
  await click(220); // a redirect off the site, in the window itself
  const here = async () => (await win.browser.page('Runtime.evaluate', { expression: 'document.body.innerText', returnByValue: true })).result.value;
  assert.match(await here(), /This page was not opened/);
  await win.browser.page('Page.navigate', { url: start });
  await settle(800);
  await click(70, { modifiers: 4 }); // a Command-click arrives as a plain one, in the window itself
  assert.match(await here(), /This page was not opened/);

  assert.deepEqual(asked.filter((a) => a.startsWith('127.0.0.1')), [], 'a refused address was asked for');
  assert.ok(lines.filter((l) => l.event === 'page-blocked').length >= 5, JSON.stringify(lines));

  v.ws.close();
  for (let i = 0; i < 150 && d.windows.size; i += 1) await settle(100);
  assert.equal(d.windows.size, 0);
  assert.ok(!fs.existsSync(path.join(root, 'projFence')), 'a profile nobody signed in to was left behind');
});
