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
  h.App.ui.loadStart('load:topics'); // a person trying again
  await h.App.ui.ensureMessagingTopicsLoaded();
  assert.deepEqual(h.lines(), []);
});

// Finding 3 ---------------------------------------------------------------

test('3: contacts, segments and campaigns failing together are all visible; all loading leaves none', () => {
  const h = boot();
  const reads = ['contacts', 'segments', 'campaigns'].map((k) => h.App.ui.loadStart(`load:${k}`, { implicit: true }));
  reads.forEach((r, i) => h.App.ui.loadFailed(r, `${['Contacts', 'Segments', 'Campaigns'][i]} load failed`));
  assert.equal(h.lines().length, 1);                                   // one line to close...
  assert.match(h.lines()[0], /3 lists could not be loaded: contacts, segments, campaigns/);   // ...naming all three
  // one that loads takes back only its own name
  h.App.ui.loadOk(reads[0]);
  assert.match(h.lines()[0], /2 lists could not be loaded: segments, campaigns/);
  reads.slice(1).forEach((r) => h.App.ui.loadOk(r));
  assert.deepEqual(h.lines(), []);
});

test('3: app.js runs its three reads through the real helpers (run, not just read)', async () => {
  const h = boot();
  h.App.state.activePage = 'dashboardPage';
  const sandbox = h.w;
  sandbox.eval(`var state = App.state; var notify = App.notify = function(){}; var api = function(u){ return App.api(u); };`);
  h.routes.set('GET /api/contacts', async () => { throw new Error('c'); });
  h.routes.set('GET /api/segments', async () => { throw new Error('s'); });
  h.routes.set('GET /api/campaigns', async () => { throw new Error('k'); });
  const src = fs.readFileSync(path.join(JS, '..', 'app.js'), 'utf8');
  // the three-read block, run as written
  const start = src.indexOf('const sharedReads = {');
  const end = src.indexOf('state.campaigns = App.normalizeApiArray(campaignsRes.value');
  assert.ok(start > 0 && end > start);
  const block = src.slice(start, src.indexOf('\n  }\n', end) + 5);
  h.App.normalizeApiArray = (v) => v;
  await sandbox.eval(`(async () => { const shouldNotifySharedDataErrors = true; ${block} })()`);
  assert.equal(h.lines().length, 1);
  assert.match(h.lines()[0], /3 lists could not be loaded: contacts, segments, campaigns/);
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

// Rework round 1 ---------------------------------------------------------

test('R1: a fixed failure does not come back after a Saved message', async () => {
  const h = boot();
  let ok = false;
  h.routes.set('GET /api/messaging/tags', async () => { if (!ok) throw new Error('boom'); return { tags: [] }; });
  const load = async () => {
    const read = h.App.ui.loadStart('load:messaging tags');
    try { await h.App.api('/api/messaging/tags'); h.App.ui.loadOk(read); } catch (e) { h.App.ui.loadFailed(read, `Could not load messaging tags: ${e.message}`); }
  };
  await load();
  assert.equal(h.lines().length, 1);
  ok = true;
  await load();
  assert.deepEqual(h.lines(), []);
  h.App.components.Toast.show('Saved', { type: 'success', id: 'save' });   // the message that used to bring it back
  assert.deepEqual(h.lines(), []);
});

test('R2: the person leaves the screen BEFORE a converted read fails: nothing on the new screen', async () => {
  const h = boot();
  let fail;
  h.routes.set('GET /api/messaging/tags', () => new Promise((_, rej) => { fail = rej; }));
  const read = h.App.ui.loadStart('load:messaging tags');
  const p = h.App.api('/api/messaging/tags').catch((e) => h.App.ui.loadFailed(read, `Could not load messaging tags: ${e.message}`));
  h.page('settingsPage');
  fail(new Error('late'));
  await p;
  assert.deepEqual(h.lines(), []);
});

test('R3: one timer tick with the queue working and videos still failing keeps the line', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => { throw new Error('nope'); });
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => { throw new Error('nope'); });
  await h.App.youtubeComments.onPageActivated();
  assert.equal(h.lines().length, 1);
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [] }));   // the timer's read works
  h.w.document.getElementById('youtubeCommentsPage').classList.remove('hidden');
  await h.App.youtubeComments.tick();
  assert.equal(h.lines().length, 1);
});

test('R4: Refresh Queue keeps the video picked in the dropdown', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [{ video_url: 'A', title: 'a' }, { video_url: 'B', title: 'b' }] }));
  await h.App.youtubeComments.onPageActivated();
  const sel = h.w.document.getElementById('commentsVideoUrlSelect');
  sel.value = 'B';
  click(h.w, 'commentsRefreshQueueBtn'); await settle();
  assert.equal(sel.value, 'B');
});

test('R5: a list that fails AGAIN after its x says so again', async () => {
  const h = boot();
  h.App.ui.loadFailed(h.App.ui.loadStart('load:x', { implicit: true }), 'first');
  closeFirst(h);
  assert.deepEqual(h.lines(), []);
  h.App.ui.loadFailed(h.App.ui.loadStart('load:x', { implicit: true }), 'second');
  assert.deepEqual(h.lines(), ['second']);
});

test('R6: Refresh Queue with the videos read failing does not say Refreshed', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => { throw new Error('nope'); });
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [] }));
  click(h.w, 'commentsRefreshQueueBtn'); await settle();
  assert.equal(h.lines().length, 1);
  assert.doesNotMatch(h.w.document.getElementById('appMessageStrip').textContent, /Refreshed scheduled/);
});

test('R8: a late failure from the previous client does not empty the new client\'s queue', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [] }));
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [agent('a1')] }));
  await h.App.youtubeComments.onPageActivated();
  let fail;
  h.routes.set('GET /api/engage/youtube-comment-agents', () => new Promise((_, rej) => { fail = rej; }));
  click(h.w, 'commentsRefreshQueueBtn'); await settle();
  h.setProject('p2');
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [agent('b1'), agent('b2'), agent('b3')] }));
  await h.App.youtubeComments.onPageActivated();
  fail(new Error('late'));
  await settle();
  assert.match(h.w.document.getElementById('commentsAgentQueueSummary').textContent, /3 saved agents/);
});

test('R9: a failed read does not wipe a video list Acquire already loaded for this client', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.App.state.acquireYoutubeVideos = [{ video_url: 'A', title: 'a' }];
  h.App.state.acquireYoutubeVideosProject = 'p1';
  h.routes.set('GET /api/acquire/youtube-videos', async () => { throw new Error('nope'); });
  await h.App.youtubeComments.onPageActivated();
  assert.equal(h.App.state.acquireYoutubeVideos.length, 1);
});

test('R10: Create Content joining a topics read another screen started still says so', async () => {
  const h = boot();
  let fail;
  h.routes.set('GET /api/messaging/topics', () => new Promise((_, rej) => { fail = rej; }));
  h.App.state.activePage = 'messagingTopicsPage';
  const first = h.App.ui.ensureMessagingTopicsLoaded();
  h.page('messagingCreatePage');                       // the first screen is left; Create Content joins
  const second = h.App.ui.ensureMessagingTopicsLoaded();
  fail(new Error('boom'));
  await Promise.all([first, second]);
  await settle();
  assert.equal(h.lines().length, 1);
  assert.match(h.lines()[0], /topics could not be loaded: boom/);
});

test('R11: a dozen lists failing together are one line', () => {
  const h = boot();
  for (let i = 0; i < 12; i += 1) h.App.ui.loadFailed(h.App.ui.loadStart(`load:list ${i}`, { implicit: true }), `Could not load list ${i}`);
  assert.equal(h.lines().length, 1);
  assert.match(h.lines()[0], /^12 lists could not be loaded/);
  closeFirst(h);
  assert.deepEqual(h.lines(), []);
});

test('R5: closing the line forgets its entries, so the next failure is not joined to old ones', () => {
  const h = boot();
  h.App.ui.loadFailed(h.App.ui.loadStart('load:a', { implicit: true }), 'A failed');
  closeFirst(h);
  h.App.ui.loadFailed(h.App.ui.loadStart('load:b', { implicit: true }), 'B failed');
  assert.deepEqual(h.lines(), ['B failed']);
});

// Rework round 2 ---------------------------------------------------------

test('R12: a late SUCCESS from the previous client does not put its queue on the new client\'s screen', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.w.document.getElementById('youtubeCommentsPage').classList.remove('hidden');
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [] }));
  let answerA;
  h.routes.set('GET /api/engage/youtube-comment-agents', () => new Promise((res) => { answerA = res; }));
  const first = h.App.youtubeComments.onPageActivated();           // client A: slow
  await settle();
  h.setProject('p2');
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [agent('b1')] }));
  await h.App.youtubeComments.onPageActivated();                   // client B: 1 entry
  answerA({ agents: [agent('a1'), agent('a2'), agent('a3')] });    // A answers late, working
  await first;
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => { throw new Error('down'); });
  await h.App.youtubeComments.tick();                              // a failed tick
  assert.match(h.w.document.getElementById('commentsAgentQueueSummary').textContent, /1 saved agent\b/);
  assert.doesNotMatch(h.w.document.getElementById('commentsAgentQueueSummary').textContent, /3 saved/);
});

test('R13: Admin Users failing after the person left says nothing on the new screen (real admin.js)', async () => {
  const h = boot();
  h.App.state.activePage = 'adminPage';
  h.App.notify = () => { h.w.App.ui.loadFailed.notified = true; h.App.components.Toast.show('NOTIFY ' + 'x', { type: 'error' }); };
  h.w.eval(read('admin.js'));
  let fail;
  h.routes.set('GET /api/admin/platform-users', () => new Promise((_, rej) => { fail = rej; }));
  const pending = h.App.admin.refresh();
  h.page('messagingTagsPage');
  fail(new Error('late'));
  await pending;
  assert.deepEqual(h.lines(), []);
});

test('R14: CRM failing after the person left says nothing on the new screen (real crm.js)', async () => {
  const h = boot();
  h.App.state.activePage = 'crmPage';
  h.App.notify = () => { h.App.components.Toast.show('NOTIFY x', { type: 'error' }); };
  h.w.eval(read('crm.js'));
  let fail;
  h.routes.set('GET /api/crm/configs', () => new Promise((_, rej) => { fail = rej; }));
  const pending = Promise.resolve(h.App.crm.onPageActivated('crmPage')).catch(() => {});
  h.page('messagingTagsPage');
  fail(new Error('late'));
  await settle();
  assert.deepEqual(h.lines(), []);
});

test('R15: closing the line with its x does not let the next failing tick write it again', () => {
  const h = boot();
  const failTick = () => h.App.ui.loadFailed(h.App.ui.loadStart('q', { background: true }), 'tick failed');
  // the person's own read failed first (not a background one)
  h.App.ui.loadFailed(h.App.ui.loadStart('q', { implicit: true }), 'opened and failed');
  closeFirst(h);
  failTick();
  assert.deepEqual(h.lines(), []);
});

test('R16: videos failing, queue loading, a save re-reading the queue: the videos failure stays', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => { throw new Error('v down'); });
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [] }));
  await h.App.youtubeComments.onPageActivated();
  assert.equal(h.lines().length, 1);
  h.routes.set('POST /api/engage/youtube-comment-agents', async () => ({ agent: agent('new') }));
  h.App.youtubeComments.openForRun({ run_id: 'r', video_url: U });
  fillSchedule(h.w);
  click(h.w, 'commentsSaveAgentBtn'); await settle();
  closeFirst(h);   // the Saved card closes; the held error comes back, as in R1
  assert.ok(h.lines().some((l) => /video list could not be loaded/.test(l)), JSON.stringify(h.lines()));
});

test('R17: an older read of a key answering late, working or failing, changes nothing', () => {
  const h = boot();
  const older = h.App.ui.loadStart('load:topics', { implicit: true });
  const newer = h.App.ui.loadStart('load:topics', { implicit: true });
  h.App.ui.loadOk(newer);
  h.App.ui.loadFailed(older, 'old read failed');
  assert.deepEqual(h.lines(), []);
  // and an older success does not take back the newer one's failure
  const o2 = h.App.ui.loadStart('load:tags', { implicit: true });
  const n2 = h.App.ui.loadStart('load:tags', { implicit: true });
  h.App.ui.loadFailed(n2, 'new read failed');
  h.App.ui.loadOk(o2);
  assert.deepEqual(h.lines(), ['new read failed']);
});

test('R18: one failure is not also reported by the page-activation catch (loadReported)', async () => {
  const h = boot();
  h.App.state.activePage = 'dashboardPage';
  h.App.notify = (msg) => h.App.components.Toast.show(`NOTIFY ${msg}`, { type: 'error' });
  h.App.manifests = [{ manifest: { id: 'm', label: 'Messaging', pageId: 'targetPage' }, onPageActivated: async () => {
    const read = h.App.ui.loadStart('load:messaging formats');
    h.App.ui.loadFailed(read, 'Could not load messaging formats: x');
    const err = new Error('x'); err.loadReported = true; throw err;
  } }];
  const el = h.w.document.createElement('section'); el.id = 'targetPage'; el.className = 'app-page hidden';
  h.w.document.body.appendChild(el);
  h.App.setActivePage('targetPage');
  await settle();
  assert.deepEqual(h.lines(), ['Could not load messaging formats: x']);
  closeFirst(h);
  assert.deepEqual(h.lines(), []);
});

test('R19: an old failure and a fresh one share the line; opening another screen redraws it', () => {
  const h = boot();
  const origNow = Date.now;
  let t = 1_000_000;
  h.w.Date.now = () => t;
  h.App.ui.loadFailed(h.App.ui.loadStart('load:old', { implicit: true }), 'old failed');
  t += 5000;
  h.App.ui.loadFailed(h.App.ui.loadStart('load:fresh', { implicit: true }), 'fresh failed');
  assert.match(h.lines()[0], /2 lists could not be loaded/);
  t += 500;
  h.page('settingsPage');
  assert.deepEqual(h.lines(), ['fresh failed']);
  h.w.Date.now = origNow;
});

test('R20: retrying one of several failed lists does not push a Post cloned message away', () => {
  const h = boot();
  h.App.ui.loadFailed(h.App.ui.loadStart('load:a', { implicit: true }), 'A failed');
  h.App.ui.loadFailed(h.App.ui.loadStart('load:b', { implicit: true }), 'B failed');
  h.App.components.Toast.show('Post cloned', { type: 'success', duration: 0 });
  h.App.ui.loadStart('load:a');                      // the person retries A
  assert.match(h.strip().textContent, /Post cloned/);
});

// Round 3 -----------------------------------------------------------------

test('R21: one failed formats read is one error, through the real App.refresh module loop in app.js', async () => {
  const h = boot();
  h.App.state.activePage = 'messagingTagsPage';
  const notified = [];
  const src = fs.readFileSync(path.join(JS, '..', 'app.js'), 'utf8');
  const start = src.indexOf('  for (const mod of App.manifests) {');
  const end = src.indexOf('\n  }\n};', start);
  assert.ok(start > 0 && end > start);
  const loop = src.slice(start, end + 4);
  h.App.manifests = [{
    manifest: { id: 'm', label: 'Messaging', pageId: 'messagingTagsPage' },
    refresh: async () => {
      const read = h.App.ui.loadStart('load:messaging formats');
      h.App.ui.loadFailed(read, 'Could not load messaging formats: x');
      const err = new Error('x'); err.loadReported = true; throw err;
    },
  }];
  h.w.notify = (m) => notified.push(m);
  await h.w.eval(`(async () => { const activePageId = 'messagingTagsPage'; ${loop} })()`);
  assert.deepEqual(notified, []);
  assert.deepEqual(h.lines(), ['Could not load messaging formats: x']);
});

test('R22: three callers share one topics read: it fails, then works, and no error stays', async () => {
  const h = boot();
  let ok = false;
  h.routes.set('GET /api/messaging/topics', async () => { await settle(); if (!ok) throw new Error('boom'); return { topics: [{ topic: 'a' }] }; });
  await Promise.all([1, 2, 3].map(() => h.App.ui.ensureMessagingTopicsLoaded()));
  assert.equal(h.lines().length, 1);
  ok = true;
  h.App.state.cachedTopicsLoaded = false;
  await Promise.all([1, 2, 3].map(() => h.App.ui.ensureMessagingTopicsLoaded()));
  assert.deepEqual(h.lines(), []);
});

test('R23: a fixed list stays fixed after Post cloned closes; only the other failure is named', () => {
  const h = boot();
  h.App.ui.loadFailed(h.App.ui.loadStart('load:a', { implicit: true }), 'A failed');
  h.App.ui.loadFailed(h.App.ui.loadStart('load:b', { implicit: true }), 'B failed');
  h.App.components.Toast.show('Post cloned', { type: 'success', duration: 0 });
  const retry = h.App.ui.loadStart('load:a');         // the person retries A
  h.App.ui.loadOk(retry);                              // and it works
  assert.match(h.strip().textContent, /Post cloned/);
  closeFirst(h);                                       // the message closes
  assert.deepEqual(h.lines(), ['B failed']);
});

test('R24: a timer read that began before a save and answers after it does not put the old schedule back', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.w.document.getElementById('youtubeCommentsPage').classList.remove('hidden');
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [{ video_url: U, title: 't' }] }));
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [agent('old')] }));
  await h.App.youtubeComments.onPageActivated();
  h.App.youtubeComments.openForRun({ run_id: 'r', video_url: U });
  await settle();
  let answerTick;
  h.routes.set('GET /api/engage/youtube-comment-agents', () => new Promise((res) => { answerTick = res; }));
  const tick = h.App.youtubeComments.tick();           // starts before the save
  await settle();
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [agent('new')] }));
  h.routes.set('POST /api/engage/youtube-comment-agents', async () => ({ agent: agent('new') }));
  fillSchedule(h.w);
  click(h.w, 'commentsSaveAgentBtn'); await settle();
  answerTick({ agents: [agent('old')] });              // answers after the save
  await tick;
  fillSchedule(h.w);
  click(h.w, 'commentsSaveAgentBtn'); await settle();
  const posts = h.calls.filter((c) => c.key === 'POST /api/engage/youtube-comment-agents');
  assert.equal(posts[posts.length - 1].body.agentId, 'new');
});

test('R25: after a client switch a queue with no agent for the video does not keep the old client\'s agent', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [{ video_url: U, title: 't' }] }));
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [agent('a-old')] }));
  await h.App.youtubeComments.onPageActivated();
  h.App.youtubeComments.openForRun({ run_id: 'r', video_url: U });
  click(h.w, 'commentsRefreshQueueBtn'); await settle();   // now holds client A's agent
  h.setProject('p2');
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [] }));
  await h.App.youtubeComments.onPageActivated();
  h.routes.set('POST /api/engage/youtube-comment-agents', async () => ({ agent: agent('b-new') }));
  fillSchedule(h.w);
  click(h.w, 'commentsSaveAgentBtn'); await settle();
  const posts = h.calls.filter((c) => c.key === 'POST /api/engage/youtube-comment-agents');
  assert.equal(posts[0].body.agentId, '');
});

test('R26: after a save whose re-read failed, opening the screen again keeps the schedule just saved', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [{ video_url: U, title: 't' }] }));
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [agent('old')] }));
  await h.App.youtubeComments.onPageActivated();
  h.App.youtubeComments.openForRun({ run_id: 'r', video_url: U });
  await settle();
  h.routes.set('POST /api/engage/youtube-comment-agents', async () => ({ agent: agent('new') }));
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => { throw new Error('outage'); });
  fillSchedule(h.w);
  click(h.w, 'commentsSaveAgentBtn'); await settle();
  await h.App.youtubeComments.openPage();            // opened again, reads still fail
  fillSchedule(h.w);
  click(h.w, 'commentsSaveAgentBtn'); await settle();
  const posts = h.calls.filter((c) => c.key === 'POST /api/engage/youtube-comment-agents');
  assert.equal(posts[posts.length - 1].body.agentId, 'new');
});

// The thumbnail loader and the format catch blocks live inside messaging.js's
// closure, so the REAL source of each is cut out and run (as R21 does for app.js).
function messagingSlice(startMarker, endMarker) {
  const src = read('messaging.js');
  const a = src.indexOf(startMarker);
  const b = src.indexOf(endMarker, a);
  assert.ok(a > 0 && b > a, `markers found: ${startMarker}`);
  return src.slice(a, b);
}

test('R27: the thumbnail read is started after the project is known, so its failure is shown', async () => {
  const h = boot();
  const code = messagingSlice('  async function loadThumbnailOptions', '  function formatDateForInput');
  h.App.state.currentProjectId = '';
  let proj = '';                                       // no project known to the page yet
  h.App.projectContext = { getSessionProjectId: () => proj };
  h.routes.set('GET /api/projects/current', async () => { proj = 'p1'; return { project: { id: 'p1' } }; });
  h.routes.set('GET /api/assets', async () => { throw new Error('assets down'); });
  const ctx = `(async () => {
    const state = App.state; const api = App.api; const cleanText = (v) => String(v || '').trim();
    const ASSET_PICKER_CONFIGS = {};
    let imageAssetOptionsLoading = null, imageAssetOptionsLoaded = false, imageAssetOptionsProjectId = '';
    let allImageAssets = [], articleBannerAssets = [], tweetImageAssets = [];
    ${messagingSlice('  async function ensureMessagingProjectContext', '  async function loadThumbnailOptions')}
    ${code}
    await loadThumbnailOptions({ force: true });
  })()`;
  await h.w.eval(ctx);
  assert.deepEqual(h.lines(), ['Could not load thumbnail images: assets down']);
});

test('R28: a failed formats re-read after a save or delete is one error, not two', async () => {
  const h = boot();
  const src = read('messaging.js');
  const re = /await refreshMessagingFormats\(\);\s*\} catch \(err\) \{([\s\S]*?)\n        \}/g;
  const bodies = [...src.matchAll(re)].map((m) => m[1]);
  assert.equal(bodies.length, 2, 'the delete and the save both re-read formats');
  const notified = [];
  h.w.notify = (m) => notified.push(m);
  for (const body of bodies) {
    await h.w.eval(`(function () { const notify = window.notify; const err = new Error('x'); err.loadReported = true; ${body.replace(/\breturn;?/g, 'return;')} })()`);
  }
  assert.deepEqual(notified, []);
  // and a failure that is the save's own is still shown
  await h.w.eval(`(function () { const notify = window.notify; const err = new Error('save failed'); ${bodies[0]} })()`);
  assert.deepEqual(notified, ['save failed']);
});

test('R29: an older queue read that answers last does not make an empty queue say it failed', async () => {
  const h = boot({ withYoutube: true });
  h.App.state.activePage = 'youtubeCommentsPage';
  h.w.document.getElementById('youtubeCommentsPage').classList.remove('hidden');
  h.routes.set('GET /api/acquire/youtube-videos', async () => ({ videos: [{ video_url: U, title: 't' }] }));
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [] }));
  await h.App.youtubeComments.onPageActivated();
  let answerOld;
  h.routes.set('GET /api/engage/youtube-comment-agents', () => new Promise((res) => { answerOld = res; }));
  const tick = h.App.youtubeComments.tick();           // the older read, still waiting
  await settle();
  h.routes.set('GET /api/engage/youtube-comment-agents', async () => ({ agents: [] }));
  click(h.w, 'commentsRefreshQueueBtn'); await settle();   // the newer read works
  answerOld({ agents: [] });                           // the older one answers last
  await tick;
  const text = h.w.document.getElementById('commentsAgentQueueList').textContent;
  assert.doesNotMatch(text, /could not be loaded/);
  assert.deepEqual(h.lines(), []);
});
