'use strict';

// SC-1183 — a list that fails to load says so once, where the person is looking.
// Every test runs the REAL scripts (core.js, components.js, youtubeComments.js)
// in jsdom; only the network is made up. Each was broken once on purpose.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const JS = path.join(__dirname, '..', '..', 'public', 'js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');

const PAGE_HTML = `<!doctype html><body>
<div id="appMessageStrip"></div>
<section id="youtubeCommentsPage" class="app-page">
  <select id="commentsVideoUrlSelect"></select>
  <input id="commentsFromDate" value="2026-01-01"><input id="commentsToDate" value="2026-02-01">
  <input id="commentsFrequencyInput" value="1"><select id="commentsTimeframeSelect"><option value="month">m</option></select>
  <select id="commentsMaxPostsSelect"><option value="1">1</option></select>
  <select id="commentsVideoCommentRatioSelect"><option value="100/0">r</option></select>
  <div id="commentsAgentQueueList"></div><div id="commentsAgentQueueSummary"></div>
  <div id="commentsPostingStatus"></div><pre id="commentsActionPreview"></pre>
  <button id="commentsSaveAgentBtn"></button><button id="commentsRefreshQueueBtn"></button>
</section></body>`;

const windows = [];
test.after(() => { windows.forEach((w) => w.close()); });

function boot({ withYoutube = false } = {}) {
  const dom = new JSDOM(PAGE_HTML, { runScripts: 'outside-only', url: 'http://localhost/', pretendToBeVisual: true });
  const w = dom.window;
  w.CSS = { escape: (v) => String(v) };   // jsdom has no CSS global; every browser does
  windows.push(w);
  w.eval(read('core.js'));
  w.eval(read('components.js'));
  const App = w.App;
  let project = 'p1';
  App.projectContext = { getSessionProjectId: () => project };
  App.state.currentProjectId = 'p1';
  App.state.activePage = 'messagingCreatePage';
  App.setPreview = () => {};
  const calls = [];
  const routes = new Map(); // "METHOD path" -> async (body) => response
  App.api = async (url, opts = {}) => {
    const key = `${opts.method || 'GET'} ${url.split('?')[0]}`;
    calls.push({ key, body: opts.body ? JSON.parse(opts.body) : null });
    const handler = routes.get(key);
    if (!handler) return {};   // a read this test does not care about
    return handler(opts);
  };
  if (withYoutube) {
    w.eval(read('youtubeComments.js'));
    App.youtubeComments.init();
  }
  const strip = () => w.document.getElementById('appMessageStrip');
  const lines = () => [...w.document.querySelectorAll('.c-message-strip__item--error .c-message-strip__text, .c-inline-error__text')].map((n) => n.textContent);
  return {
    w, App, calls, routes, strip, lines,
    setProject: (p) => { project = p; App.state.currentProjectId = p; },
    page: (id) => { App.state.activePage = id; App.ui.loadScreenChanged(); },
  };
}

const click = (w, id) => w.document.getElementById(id).dispatchEvent(new w.Event('click', { bubbles: true }));
const settle = () => new Promise((r) => setTimeout(r, 20));
const closeFirst = (h) => h.w.document.querySelector('.c-message-strip__close').click();

// Finding 1 ---------------------------------------------------------------

test('1: Create Content with the topics read failing says so on that screen', async () => {
  const h = boot();
  h.routes.set('GET /api/messaging/topics', async () => { throw new Error('boom'); });
  await h.App.ui.ensureMessagingTopicsLoaded();
  assert.equal(h.lines().length, 1);
  assert.match(h.lines()[0], /topics could not be loaded: boom/);
});

test('1: a second read of the same address does not clear the first one\'s line, and does not stack', async () => {
  const h = boot();
  h.routes.set('GET /api/messaging/topics', async () => { throw new Error('boom'); });
  await h.App.ui.ensureMessagingTopicsLoaded();
  await h.App.ui.ensureMessagingTopicsLoaded();   // another dropdown, same address, still failing
  assert.equal(h.lines().length, 1);
  // ...and a second read that is SERVED FROM THE CACHE never touches it either.
  h.App.state.cachedTopicsLoaded = true;
  await h.App.ui.ensureMessagingTopicsLoaded();
  assert.equal(h.lines().length, 1);
});

test('1: nothing is written if the person left the screen before the read failed', async () => {
  const h = boot();
  let fail;
  h.routes.set('GET /api/messaging/topics', () => new Promise((_, reject) => { fail = reject; }));
  const pending = h.App.ui.ensureMessagingTopicsLoaded();
  h.page('settingsPage');
  fail(new Error('late'));
  await pending;
  assert.deepEqual(h.lines(), []);
});

test('1: the line goes when the read succeeds', async () => {
  const h = boot();
  let ok = false;
  h.routes.set('GET /api/messaging/topics', async () => { if (!ok) throw new Error('boom'); return { topics: [{ topic: 'a' }] }; });
  await h.App.ui.ensureMessagingTopicsLoaded();
  assert.equal(h.lines().length, 1);
  ok = true;
  h.App.ui.loadStart('messaging:topics'); // a person trying again
  await h.App.ui.ensureMessagingTopicsLoaded();
  assert.deepEqual(h.lines(), []);
});

// Finding 3 ---------------------------------------------------------------

test('3: contacts, segments and campaigns failing together are all visible; all loading leaves none', () => {
  const h = boot();
  const reads = ['contacts', 'segments', 'campaigns'].map((k) => h.App.ui.loadStart(`shared:${k}`, { implicit: true }));
  reads.forEach((r, i) => h.App.ui.loadFailed(r, `${['Contacts', 'Segments', 'Campaigns'][i]} load failed`));
  const seen = [];
  for (let i = 0; i < 3; i += 1) { seen.push(...h.lines()); closeFirst(h); }
  assert.deepEqual(seen.sort(), ['Campaigns load failed', 'Contacts load failed', 'Segments load failed']);
  // a retry that works clears only its own
  const again = ['contacts', 'segments', 'campaigns'].map((k) => h.App.ui.loadStart(`shared:${k}`, { implicit: true }));
  again.forEach((r) => h.App.ui.loadFailed(r, 'x'));
  again.forEach((r) => h.App.ui.loadOk(r));
  assert.deepEqual(h.lines(), []);
});

test('3: app.js starts three separately named reads and reports each one by its own', () => {
  const src = fs.readFileSync(path.join(JS, '..', 'app.js'), 'utf8');
  for (const k of ['contacts', 'segments', 'campaigns']) {
    assert.match(src, new RegExp(`loadStart\\('shared:${k}'`));
    assert.match(src, new RegExp(`loadFailed\\(sharedReads\\.${k}`));
    assert.match(src, new RegExp(`loadOk\\(sharedReads\\.${k}`));
  }
});

// Finding 4 ---------------------------------------------------------------

test('4: a read on a timer does not take back an error nobody has seen, nor repeat one', () => {
  const h = boot();
  const person = h.App.ui.loadStart('q');
  h.App.ui.loadFailed(person, 'person read failed');
  const tick = h.App.ui.loadStart('q', { background: true });
  assert.equal(h.App.ui.loadOk(tick), false);          // the timer succeeds: the line stays
  assert.deepEqual(h.lines(), ['person read failed']);
  // a timer that keeps failing writes once, not every tick
  const h2 = boot();
  h2.App.ui.loadFailed(h2.App.ui.loadStart('q', { background: true }), 'tick failed');
  closeFirst(h2);
  h2.App.ui.loadFailed(h2.App.ui.loadStart('q', { background: true }), 'tick failed');
  assert.deepEqual(h2.lines(), []);
});

// Findings 2, 5, 6 --------------------------------------------------------

const U = 'https://youtu.be/u';
function fillSchedule(w) {
  const d = w.document;
  d.getElementById('commentsVideoUrlSelect').value = U;
  d.getElementById('commentsFromDate').value = '2026-01-01';
  d.getElementById('commentsToDate').value = '2026-02-01';
}
const agent = (id) => ({ id, videoUrl: U, scheduleNote: `note ${id}` });

test('2: YouTube Comments failing on open is ONE line, and Refresh Queue clears it', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => { throw new Error('nope'); });
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => { throw new Error('nope'); });
  await h.App.youtubeComments.onPageActivated();
  assert.equal(h.lines().length, 1);
  assert.match(h.lines()[0], /lists could not be loaded/);
  assert.doesNotMatch(h.lines()[0], /refresh failed/i);
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [] }));
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [] }));
  click(h.w, 'commentsRefreshQueueBtn');
  await settle();
  assert.deepEqual(h.lines(), []);
});

test('2: pressing Refresh Queue takes the old line back at once, before the new read answers', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => { throw new Error('nope'); });
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => { throw new Error('nope'); });
  await h.App.youtubeComments.onPageActivated();
  assert.equal(h.lines().length, 1);
  h.routes.set('GET /api/acquire/youtube-videos', () => new Promise(() => {}));   // never answers
  click(h.w, 'commentsRefreshQueueBtn');
  await settle();
  assert.deepEqual(h.lines(), []);
});

test('5: a failed list read after a good save does not put the old schedule back', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  let agentsOk = true;
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [{ video_url: U, title: 't' }] }));
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => { if (!agentsOk) throw new Error('down'); return { agents: [agent('old')] }; });
  h.routes.set('POST /api/engage/youtube-comment-agents', async () => ({ agent: agent('new') }));
  await h.App.youtubeComments.onPageActivated();
  h.App.youtubeComments.openForRun({ run_id: 'r', video_url: U });
  click(h.w, 'commentsRefreshQueueBtn'); await settle();            // now holds the old agent
  agentsOk = false;
  fillSchedule(h.w);
  click(h.w, 'commentsSaveAgentBtn'); await settle();                // saves "new"; the re-read fails
  agentsOk = true;
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => { throw new Error('down'); });
  fillSchedule(h.w);
  click(h.w, 'commentsSaveAgentBtn'); await settle();                // a second save names the agent it holds
  const posts = h.calls.filter((c) => c.key === 'POST /api/engage/youtube-comment-agents');
  assert.equal(posts[0].body.agentId, 'old');
  assert.equal(posts[1].body.agentId, 'new');
});

test('6: after a project switch a failed read does not leave the previous client\'s queue on screen', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [] }));
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [agent('a1'), agent('a2')] }));
  await h.App.youtubeComments.onPageActivated();
  assert.match(h.w.document.getElementById('commentsAgentQueueSummary').textContent, /2 saved agents/);
  h.setProject('p2');
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => { throw new Error('down'); });
  click(h.w, 'commentsRefreshQueueBtn'); await settle();
  assert.doesNotMatch(h.w.document.getElementById('commentsAgentQueueSummary').textContent, /saved agents/);
  assert.match(h.w.document.getElementById('commentsAgentQueueList').textContent, /could not be loaded/);
});

test('a failed read on the same project leaves what was on screen', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [] }));
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [agent('a1')] }));
  await h.App.youtubeComments.onPageActivated();
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => { throw new Error('down'); });
  click(h.w, 'commentsRefreshQueueBtn'); await settle();
  assert.match(h.w.document.getElementById('commentsAgentQueueSummary').textContent, /1 saved agent/);
  assert.equal(h.lines().length, 1);
});
