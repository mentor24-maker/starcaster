'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = require('../../lib/weeklyReportHome.js');
const drive = require('../../lib/weeklyReportDrive.js');

/**
 * Task 86bc0nbwq. The weekly report wrote into the Mini's own code checkout,
 * which made `git status` non-empty, which stopped the Mini updating itself —
 * so it silently ran a week-old pipeline. On 2026-09-14 that cost 7 merges,
 * including the same day's pipeline fixes.
 *
 * Two things are under test here and they fail in opposite directions. The
 * home guard fails LOUDLY by design (a report in a checkout is the incident).
 * The uploader's danger is the other one: reporting success for bytes that
 * never landed, which is the shape of CLAUDE.md landmine 15 and DOCTRINE §5.21.
 *
 * Everything below runs with no network and no Google account: the Drive client
 * is injected, so a test can make Drive answer 200 with the wrong size, which
 * is the case that matters and the one a live test could never stage.
 */

// ── Where the report is allowed to write ──────────────────────────────────

test('the default home is outside every git checkout', () => {
  const verdict = home.checkReportHome({ HOME: os.homedir() });
  assert.equal(verdict.ok, true, verdict.message);
  assert.equal(verdict.checkout, null);
});

test('a home inside a checkout is REFUSED, and says which checkout', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-home-'));
  try {
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    const inside = path.join(repo, 'docs', 'reports');

    const verdict = home.checkReportHome({ WEEKLY_REPORT_DIR: inside });
    assert.equal(verdict.ok, false, 'a folder inside a repo must not be accepted');
    assert.equal(verdict.checkout, fs.realpathSync(repo), 'and it names the repo it found');
    assert.match(verdict.message, /stops that machine updating itself/,
      'the message says what it costs, not just that it refused');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a WORKTREE counts as a checkout — .git is a file there, not a directory', () => {
  // This is the case the guard most needs to catch and the easiest to miss: a
  // linked worktree carries `.git` as a FILE. A guard that only looked for a
  // directory would call every worktree "outside a checkout", and a worktree is
  // deleted the moment its thread ships.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-home-wt-'));
  try {
    const wt = path.join(tmp, 'worktree');
    fs.mkdirSync(wt, { recursive: true });
    fs.writeFileSync(path.join(wt, '.git'), 'gitdir: /somewhere/.git/worktrees/x\n');

    const verdict = home.checkReportHome({ WEEKLY_REPORT_DIR: path.join(wt, 'out') });
    assert.equal(verdict.ok, false, 'a worktree is a checkout');
    assert.equal(verdict.checkout, fs.realpathSync(wt));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a SYMLINK into a repo is caught too — the easiest way for this guard to fail open', () => {
  // ~/Documents/Starcaster made as a tidy shortcut into the checkout reads as
  // "outside every repo" to anything that only calls path.resolve, and the
  // report lands back in the checkout with the guard reporting all clear.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-home-link-'));
  try {
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    const link = path.join(tmp, 'Starcaster');
    fs.symlinkSync(path.join(repo, 'docs'), link);

    const verdict = home.checkReportHome({ WEEKLY_REPORT_DIR: path.join(link, 'Weekly Reports') });
    assert.equal(verdict.ok, false, 'the symlink hid the repo from the guard');
    assert.equal(verdict.checkout, fs.realpathSync(repo));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('WEEKLY_REPORT_DIR overrides the default, and the default is under HOME', () => {
  assert.equal(home.reportHome({ WEEKLY_REPORT_DIR: '/tmp/somewhere' }), '/tmp/somewhere');
  assert.equal(home.reportHome({ HOME: '/Users/x' }), path.join('/Users/x', home.DEFAULT_HOME));
});

test('the default home is NOT in a folder macOS guards against scheduled jobs (SC-797)', () => {
  // ~/Documents was the default, and launchd may not list it: five Mondays
  // wrote their edition and then died with EPERM rebuilding the index.
  const top = home.DEFAULT_HOME.split(path.sep)[0];
  for (const guarded of home.PROTECTED_FOLDERS) {
    assert.ok(!(home.DEFAULT_HOME === guarded || home.DEFAULT_HOME.startsWith(guarded + path.sep)),
      `the default home ${home.DEFAULT_HOME} is inside ~/${guarded}, which a launchd job cannot read`);
  }
  assert.notEqual(top, 'Documents');
});

test('old editions are carried over from ~/Documents — never overwriting, never deleting', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-carry-'));
  try {
    const legacy = path.join(tmp, home.LEGACY_HOME);
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, '2026-10-18.html'), 'old figures\n');
    fs.writeFileSync(path.join(legacy, '2026-10-18.data.json'), '{}\n');
    fs.writeFileSync(path.join(legacy, '2026-11-08.html'), 'old figures, superseded\n');
    fs.writeFileSync(path.join(legacy, 'index.html'), 'stale index\n');
    const target = path.join(tmp, home.DEFAULT_HOME);
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, '2026-11-08.html'), 'his narrative\n');

    const result = home.carryOverLegacyEditions({ HOME: tmp });
    assert.equal(result.reason, null);
    assert.deepEqual(result.copied.sort(), ['2026-10-18.data.json', '2026-10-18.html']);
    assert.deepEqual(result.kept, ['2026-11-08.html']);
    assert.equal(fs.readFileSync(path.join(target, '2026-11-08.html'), 'utf8'), 'his narrative\n',
      'a page already in the new home is never overwritten');
    assert.equal(fs.existsSync(path.join(target, 'index.html')), false,
      'the index is rebuilt by the run, not copied stale');
    assert.equal(fs.existsSync(path.join(legacy, '2026-10-18.html')), true, 'nothing is deleted');

    const again = home.carryOverLegacyEditions({ HOME: tmp });
    assert.deepEqual(again.copied, [], 'a second run copies nothing');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('an unreadable old folder is a sentence, not a crash', () => {
  // Under launchd this is the expected answer: the old folder is the one macOS
  // will not let the job list. The report must go on regardless.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-carry-eperm-'));
  const legacy = path.join(tmp, home.LEGACY_HOME);
  try {
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, '2026-10-18.html'), 'x\n');
    fs.chmodSync(legacy, 0o000);
    let readable = true;
    try { fs.readdirSync(legacy); } catch { readable = false; }
    if (readable) return; // running as root: permissions cannot be staged here
    const result = home.carryOverLegacyEditions({ HOME: tmp });
    assert.deepEqual(result.copied, []);
    assert.match(result.reason, /could not read the old folder/);
  } finally {
    try { fs.chmodSync(legacy, 0o755); } catch { /* already gone */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('an explicit WEEKLY_REPORT_DIR is left alone by the carry-over', () => {
  const result = home.carryOverLegacyEditions({ HOME: '/nonexistent', WEEKLY_REPORT_DIR: '/tmp/x' });
  assert.deepEqual(result.copied, []);
  assert.match(result.reason, /WEEKLY_REPORT_DIR is set/);
});

// ── The uploader ──────────────────────────────────────────────────────────

/**
 * A Drive that works. `sizes` lets a test lie about what Drive stored, which is
 * the whole reason the read-back exists.
 */
function fakeDrive(overrides = {}) {
  const state = { files: new Map(), folders: new Map(), calls: [] };
  const base = {
    state,
    async getAccessToken() { state.calls.push('token'); return { ok: true, data: { accessToken: 't' } }; },
    async getFileMetadata(token, id) {
      state.calls.push(`meta:${id}`);
      if (id === 'PARENT') return { ok: true, data: { id, name: 'Starcaster', mimeType: 'application/vnd.google-apps.folder' } };
      const f = state.files.get(id);
      if (!f) return { ok: false, error: `no such file ${id}` };
      if (f.mimeType === 'application/vnd.google-apps.document') {
        // A Google Doc has no size in Drive — the reason its read-back differs.
        return { ok: true, data: { id, name: f.name, mimeType: f.mimeType, webViewLink: `https://docs/${id}` } };
      }
      return { ok: true, data: { id, name: f.name, mimeType: f.mimeType, size: String(f.bytes), webViewLink: `https://drive/${id}` } };
    },
    async findFolderByName(token, parentId, name) {
      state.calls.push(`findFolder:${name}`);
      const hit = [...state.folders.entries()].find(([, f]) => f.name === name && f.parent === parentId);
      return { ok: true, data: hit ? { id: hit[0], name } : null };
    },
    async createFolder(token, parentId, name) {
      state.calls.push(`createFolder:${name}`);
      const id = `folder-${state.folders.size + 1}`;
      state.folders.set(id, { name, parent: parentId });
      return { ok: true, data: { id, name } };
    },
    async findFileByName(token, parentId, name, options = {}) {
      state.calls.push(`findFile:${name}`);
      // Like the real query: `options.mimeType` narrows it to that type.
      const hit = [...state.files.entries()].find(([, f]) => f.name === name && f.parent === parentId
        && (!options.mimeType || f.mimeType === options.mimeType));
      if (!hit) return { ok: true, data: null };
      const isDoc = hit[1].mimeType === 'application/vnd.google-apps.document';
      return { ok: true, data: { id: hit[0], name, mimeType: hit[1].mimeType, ...(isDoc ? {} : { size: String(hit[1].bytes) }) } };
    },
    async uploadFile({ folderId, fileName, mimeType, driveMimeType, fileBuffer }) {
      state.calls.push(`upload:${fileName}`);
      const id = `file-${state.files.size + 1}`;
      state.files.set(id, {
        name: fileName, parent: folderId, bytes: fileBuffer.length,
        mimeType: driveMimeType || mimeType, text: fileBuffer.toString('utf8'),
      });
      return { ok: true, data: { id } };
    },
    async updateFileMedia({ fileId, fileBuffer }) {
      state.calls.push(`update:${fileId}`);
      const f = state.files.get(fileId);
      f.bytes = fileBuffer.length;
      f.text = fileBuffer.toString('utf8');
      return { ok: true, data: { id: fileId } };
    },
    async exportFileAsText(token, id) {
      state.calls.push(`export:${id}`);
      const f = state.files.get(id);
      if (!f) return { ok: false, error: `no such file ${id}` };
      return { ok: true, data: { text: String(f.text || '').replace(/<[^>]*>/g, ' ') } };
    },
    async trashFile(token, id) {
      state.calls.push(`trash:${id}`);
      // Trashed files drop out of every listing and lookup, as in Drive.
      const f = state.files.get(id);
      if (!f) return { ok: false, error: `no such file ${id}` };
      state.files.delete(id);
      state.trashed = [...(state.trashed || []), { id, ...f }];
      return { ok: true, data: { id, trashed: true } };
    },
    async listFilesInFolder(token, folderId) {
      state.calls.push(`list:${folderId}`);
      const files = [...state.files.entries()]
        .filter(([, f]) => f.parent === folderId)
        .map(([id, f]) => ({
          id, name: f.name, mimeType: f.mimeType || '', size: f.bytes,
          webViewLink: f.mimeType === 'application/vnd.google-apps.document' ? `https://docs/${id}` : `https://drive/${id}`,
        }));
      return { ok: true, data: files };
    },
  };
  return Object.assign(base, overrides);
}

function edition(tmp, name = '2026-09-14') {
  fs.mkdirSync(tmp, { recursive: true });
  const html = path.join(tmp, `${name}.html`);
  const json = path.join(tmp, `${name}.data.json`);
  const index = path.join(tmp, 'index.html');
  fs.writeFileSync(html, '<!doctype html>the figures\n');
  fs.writeFileSync(json, '{"window":{}}\n');
  fs.writeFileSync(index, '<!doctype html>the editions\n');
  return [html, json, index];
}

const ENV = { WEEKLY_REPORT_DRIVE_FOLDER_ID: 'PARENT', WEEKLY_REPORT_DRIVE_SUBFOLDER: 'Weekly Reports' };

test('an edition lands in Projects › Starcaster › Weekly Reports, creating the sub-folder once', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-up-'));
  try {
    const files = edition(tmp);
    const d = fakeDrive();

    const first = await drive.uploadEdition({ files, env: ENV }, d);
    assert.equal(first.ok, true, first.error);
    assert.deepEqual(first.uploaded.map((f) => f.name).sort(),
      ['2026-09-14.data.json', '2026-09-14.html', 'index.html']);
    assert.equal(d.state.calls.filter((c) => c.startsWith('createFolder')).length, 1);

    // Run it again — a Monday that failed halfway does get run again. The same
    // three names must be UPDATED, not duplicated: Drive has no unique-name
    // rule, so two files called 2026-09-14.html would sit side by side with
    // nothing saying which is current.
    const second = await drive.uploadEdition({ files, env: ENV }, d);
    assert.equal(second.ok, true, second.error);
    assert.equal(d.state.files.size, 3, 'the second run duplicated files in the folder');
    assert.equal(d.state.calls.filter((c) => c.startsWith('createFolder')).length, 1,
      'and it found the existing folder instead of making a second one');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('bytes that did not land are a FAILURE, however cheerful Drive was about it', async () => {
  // The break test for the read-back. Drive answers 200 with a file id, and the
  // stored size is wrong — the exact shape of a write that reports success and
  // changes nothing (CLAUDE.md landmine 15).
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-up-short-'));
  try {
    const files = edition(tmp);
    const d = fakeDrive();
    const honest = d.uploadFile;
    d.uploadFile = async (args) => {
      const res = await honest(args);
      d.state.files.get(res.data.id).bytes = 0;   // "stored", empty
      return res;
    };

    const result = await drive.uploadEdition({ files, env: ENV }, d);
    assert.equal(result.ok, false, 'an empty file in Drive was reported as a success');
    assert.match(result.error, /did not land whole/);
    assert.match(result.error, /bytes here and Drive reports/, 'and it prints both numbers');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Drive reporting no size at all is also a failure, not a pass by default', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-up-nosize-'));
  try {
    const files = edition(tmp);
    const d = fakeDrive({
      async getFileMetadata(token, id) {
        if (id === 'PARENT') return { ok: true, data: { id, mimeType: 'application/vnd.google-apps.folder' } };
        return { ok: true, data: { id, name: 'x', webViewLink: 'https://drive/x' } };  // no size
      },
    });
    const result = await drive.uploadEdition({ files, env: ENV }, d);
    assert.equal(result.ok, false, 'an unreadable size must not count as a match');
    assert.match(result.error, /no size at all/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('an expired Google sign-in says it needs a browser login, and whose', async () => {
  // This is the live state of the credential as of 2026-09-14 — Google answers
  // `invalid_grant` — so it is the message the first real run will produce.
  // "invalid_grant" on its own has cost this repo hours.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-up-auth-'));
  try {
    const files = edition(tmp);
    // THE EXACT STRING THE LIVE CREDENTIAL PRODUCED on 2026-09-14. Google's
    // error_description for a dead refresh token is the words "Bad Request",
    // which names nothing — the cause is in `error`. lib/googleDrive.js used to
    // prefer the description and drop the code, so this message was unreachable
    // in real life while passing a test written against a tidier fixture.
    const d = fakeDrive({ async getAccessToken() { return { ok: false, error: 'invalid_grant: Bad Request' }; } });
    const result = await drive.uploadEdition({ files, env: ENV }, d);
    assert.equal(result.ok, false);
    assert.match(result.error, /browser login/);
    assert.match(result.error, /mentor24@gmail\.com/, 'and names the account it has to be');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a parent folder that cannot be opened is reported before anything is written', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-up-parent-'));
  try {
    const files = edition(tmp);
    const d = fakeDrive({ async getFileMetadata() { return { ok: false, error: 'File not found: PARENT.' }; } });
    const result = await drive.uploadEdition({ files, env: ENV }, d);
    assert.equal(result.ok, false);
    assert.match(result.error, /could not be opened by the account/);
    assert.ok(!d.state.calls.some((c) => c.startsWith('createFolder')), 'and it made no folder on the way');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('nothing on disk is a failure, not an empty success', async () => {
  const result = await drive.uploadEdition(
    { files: ['/nowhere/2026-09-14.html'], env: ENV },
    fakeDrive(),
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /nothing on disk/);
  assert.deepEqual(result.skipped, ['2026-09-14.html']);
});

test('the committed folder id is the one under Projects on mentor24, not the other Starcaster', () => {
  assert.equal(drive.DEFAULT_PARENT_FOLDER_ID, '1cnnlchiXlFQj_D_iv-x0mj1P1TGqP8KC');
  assert.equal(drive.driveConfig({}).subfolder, 'Weekly Reports');
  assert.equal(drive.driveConfig({ WEEKLY_REPORT_DRIVE_SUBFOLDER: 'Other' }).subfolder, 'Other');
});

test('a failed Google sign-in keeps the error CODE, not just the description', () => {
  // The other half of the test above, at the source. `invalid_grant` is the
  // only actionable word Google sends back; "Bad Request" is the description
  // that accompanies it and says nothing at all.
  const src = fs.readFileSync(path.resolve(__dirname, '..', '..', 'lib', 'googleDrive.js'), 'utf8');
  const fn = src.slice(src.indexOf('async function getAccessToken('), src.indexOf('async function fetchDriveFileMedia('));
  assert.match(fn, /\[code, detail\]/, 'both halves are reported');
  assert.ok(!/payload\.error_description \|\| payload\.error/.test(fn),
    'the description must not be preferred over the code — that is what hid invalid_grant');
});


// ── Round 1 of 86bc0nbwq: three things the uploader will not do ────────────
//
// Each of these is a defect the first version shipped with, and each one
// reported perfect success while doing the wrong thing — which is why they are
// worth tests rather than care.

/** Two dated pages and a data file, on disk. */
function editionFiles(tmp, dates) {
  fs.mkdirSync(tmp, { recursive: true });
  const out = [];
  for (const d of dates) {
    const html = path.join(tmp, `${d}.html`);
    fs.writeFileSync(html, `<p>the figures for ${d}</p>\n`);
    out.push(html);
  }
  const json = path.join(tmp, `${dates[dates.length - 1]}.data.json`);
  fs.writeFileSync(json, '{"window":{}}\n');
  out.push(json);
  return out;
}

const listIndex = (editions) => `<ul>${editions.map((e) => `<li><a href="${e.link}">${e.date}</a></li>`).join('')}</ul>`;

test('a page somebody has written on is NOT overwritten by a re-run', async () => {
  // THE DEFECT. The narrative ticket tells Dane to download the edition page,
  // write on it and put it back under the same name. A Monday that failed
  // halfway gets run again — and the second run used to upload the bare figures
  // over his writing and report success. Unrecoverable, and silent.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-preserve-'));
  try {
    const [page, json] = editionFiles(tmp, ['2026-09-14']);
    const d = fakeDrive();

    const first = await drive.uploadEdition({ files: [page, json], preserveExisting: [page], env: ENV }, d);
    assert.equal(first.ok, true, first.error);
    assert.deepEqual(first.uploaded.map((f) => f.name).sort(), ['2026-09-14.data.json', '2026-09-14.html'],
      'the first run has nothing to preserve — the page is not there yet');
    assert.deepEqual(first.preserved, [], 'and it says so');

    const pageId = [...d.state.files.entries()].find(([, f]) => f.name === '2026-09-14.html')[0];
    d.state.files.get(pageId).bytes = 4242;          // stand-in for "Dane wrote on it"

    const second = await drive.uploadEdition({ files: [page, json], preserveExisting: [page], env: ENV }, d);
    assert.equal(second.ok, true, second.error);
    assert.equal(d.state.files.get(pageId).bytes, 4242,
      'the re-run replaced a page somebody had written on with the bare figures');
    assert.deepEqual(second.preserved.map((f) => f.name), ['2026-09-14.html'],
      'and a file quietly not uploaded is the same defect the other way round — it has to be named');
    assert.deepEqual(second.uploaded.map((f) => f.name), ['2026-09-14.data.json'],
      'the machine-owned file beside it is still refreshed, which is what a half-failed re-run needs');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('the index lists what is IN DRIVE, not what this machine happens to have', async () => {
  // THE DEFECT. The index was rebuilt from the local staging folder and uploaded
  // over the Drive copy. Moving `weekly-report` to another machine is a one-line
  // edit in lib/nodeRoles.js and explicitly supported — and on that machine the
  // staging folder holds one edition, so the published index would list one
  // while every earlier edition sat in Drive unlisted. Any tidy of the local
  // folder does the same.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-index-'));
  try {
    const d = fakeDrive();

    const older = editionFiles(path.join(tmp, 'machine-1'), ['2026-09-07']);
    const a = await drive.uploadEdition({ files: older, indexFrom: listIndex, env: ENV }, d);
    assert.equal(a.ok, true, a.error);
    assert.equal(a.index.editions, 1);

    // A DIFFERENT machine. Its folder has never seen 2026-09-07.
    const newer = editionFiles(path.join(tmp, 'machine-2'), ['2026-09-14']);
    const b = await drive.uploadEdition({ files: newer, indexFrom: listIndex, env: ENV }, d);
    assert.equal(b.ok, true, b.error);
    assert.equal(b.index.editions, 2,
      'an index built from the local folder would list one edition and orphan every earlier one');

    const indexId = [...d.state.files.entries()].find(([, f]) => f.name === 'index.html')[0];
    assert.ok(d.state.files.get(indexId).bytes > 0, 'and the index really was written');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('the editions an index lists are dated pages, newest first, with Drive links', () => {
  const editions = drive.editionsFromListing([
    { id: 'a', name: '2026-09-07.html', webViewLink: 'https://drive/a' },
    { id: 'b', name: '2026-09-14.html', webViewLink: 'https://drive/b' },
    { id: 'c', name: '2026-09-14.data.json', webViewLink: 'https://drive/c' },
    { id: 'd', name: 'index.html', webViewLink: 'https://drive/d' },
    { id: 'e', name: 'notes from Dane.html', webViewLink: 'https://drive/e' },
    { id: 'f', name: '2026-08-31.html' },
  ]);
  assert.deepEqual(editions.map((e) => e.date), ['2026-09-14', '2026-09-07', '2026-08-31'],
    'newest first, and only dated pages — the data files, the index and anything a person drops in are not editions');
  assert.equal(editions[0].link, 'https://drive/b', 'the link is the one that opens it in Drive');
  assert.equal(editions[2].link, 'https://drive.google.com/file/d/f/view',
    'and a listing with no webViewLink still gets a link that works, rather than a blank href');
});

test('an index that could not be built from Drive is a FAILURE, not a short index', async () => {
  // The read this depends on can fail, and the tempting fallback — "use what is
  // on disk" — is the defect above, arriving through the error path. A folder
  // that cannot be listed means the index would silently drop every edition it
  // could not see, so the run stops and says exactly that.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-index-fail-'));
  try {
    const files = editionFiles(tmp, ['2026-09-14']);
    const d = fakeDrive({
      async listFilesInFolder() { return { ok: false, error: 'Drive said 503' }; },
    });
    const res = await drive.uploadEdition({ files, indexFrom: listIndex, env: ENV }, d);
    assert.equal(res.ok, false, 'a listing that failed cannot produce an honest index');
    assert.match(res.error, /dropped every edition it could not see/);
    assert.match(res.error, /Drive said 503/, 'and it keeps the reason Drive gave');
    assert.equal(res.uploaded.length, 2, 'the edition files that DID land are still named');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('an index that did not land whole is a failure too — same read-back as every other file', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-index-short-'));
  try {
    const files = editionFiles(tmp, ['2026-09-14']);
    const d = fakeDrive();
    const honest = d.uploadFile;
    d.uploadFile = async (args) => {
      const res = await honest(args);
      if (args.fileName === 'index.html') d.state.files.get(res.data.id).bytes = 0;
      return res;
    };
    const res = await drive.uploadEdition({ files, indexFrom: listIndex, env: ENV }, d);
    assert.equal(res.ok, false, 'an index that "uploaded" empty is a folder of editions nothing lists');
    assert.match(res.error, /index\.html is \d+ bytes here and Drive reports 0 bytes/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('no index is written at all when none was asked for', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-no-index-'));
  try {
    const files = editionFiles(tmp, ['2026-09-14']);
    const d = fakeDrive();
    const res = await drive.uploadEdition({ files, env: ENV }, d);
    assert.equal(res.ok, true, res.error);
    assert.equal(res.index, null);
    assert.ok(!d.state.calls.some((c) => c.startsWith('list:')),
      'and it did not spend a Drive call working out an index nobody wanted');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});


// ── SC-945: each edition, and the index, as a Google Doc ───────────────────
//
// Drive cannot show an .html file as a page: opened there it is its own source
// code. Dane, 2026-11-30: "These pages are rendered as HTML markup in Google
// docs." So the page is also made into a Google Doc, and these tests hold the
// Doc to the same rules as the page: a person's once it exists, and read back.

const DOC = 'application/vnd.google-apps.document';
const fileNamed = (d, name) => [...d.state.files.entries()].find(([, f]) => f.name === name);

test('a new week makes a Google Doc of the edition, and the index links the Doc', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-new-'));
  try {
    const [page, json] = editionFiles(tmp, ['2026-11-29']);
    const d = fakeDrive();
    const res = await drive.uploadEdition({ files: [page, json], preserveExisting: [page], docs: [page], indexFrom: listIndex, env: ENV }, d);
    assert.equal(res.ok, true, res.error);

    const [docId, doc] = fileNamed(d, '2026-11-29');
    assert.equal(doc.mimeType, DOC, 'the edition was stored as a Google Doc, not as another .html');
    assert.deepEqual(res.docs.map((f) => f.name).sort(), ['2026-11-29', 'index']);
    assert.ok(res.docs.every((f) => f.chars > 0), 'and each Doc was exported and found to have text');
    assert.ok(fileNamed(d, '2026-11-29.html'), 'the .html stays beside it — the re-run protection reads it');
    assert.ok(fileNamed(d, '2026-11-29.data.json'), 'and so does the figures file');

    const [, indexDoc] = fileNamed(d, 'index');
    assert.equal(indexDoc.mimeType, DOC, 'the index is a Google Doc too');
    assert.match(indexDoc.text, new RegExp(`https://docs/${docId}`), 'and it links the edition DOC, not the code page');
    assert.equal(res.index.editions, 1, 'a page and its Doc are ONE edition, not two');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a re-run leaves an existing edition Doc untouched and names it; the index Doc is rewritten in place', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-rerun-'));
  try {
    const [page, json] = editionFiles(tmp, ['2026-11-29']);
    const d = fakeDrive();
    const args = { files: [page, json], preserveExisting: [page], docs: [page], indexFrom: listIndex, env: ENV };
    assert.equal((await drive.uploadEdition(args, d)).ok, true);

    const [docId, doc] = fileNamed(d, '2026-11-29');
    doc.text = '<h1>Dane wrote the narrative here</h1>';   // the Doc is where he writes now
    const [indexId] = fileNamed(d, 'index');
    const filesBefore = d.state.files.size;

    const again = await drive.uploadEdition(args, d);
    assert.equal(again.ok, true, again.error);
    assert.equal(d.state.files.get(docId).text, '<h1>Dane wrote the narrative here</h1>',
      'the re-run rewrote the Doc somebody had written in');
    assert.ok(again.preserved.some((f) => f.name === '2026-11-29' && f.kind === 'doc'),
      'and a Doc quietly not rewritten must be NAMED');
    assert.ok(!d.state.calls.includes(`update:${docId}`), 'not a single write reached it');
    assert.equal(d.state.files.size, filesBefore, 'nothing was duplicated');
    assert.equal(fileNamed(d, 'index')[0], indexId, 'the index Doc kept its id, so its link still works');
    assert.deepEqual(again.docs.map((f) => f.name), ['index']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a conversion Drive did not do is a FAILURE — a Doc stored as text/html opens as code', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-noconv-'));
  try {
    const [page, json] = editionFiles(tmp, ['2026-11-29']);
    const d = fakeDrive();
    const honest = d.uploadFile;
    d.uploadFile = async (args) => honest({ ...args, driveMimeType: '' });   // Drive ignores the conversion
    const res = await drive.uploadEdition({ files: [page, json], preserveExisting: [page], docs: [page], env: ENV }, d);
    assert.equal(res.ok, false, 'an unconverted "Doc" was reported as a success');
    assert.match(res.error, /conversion did not happen/);
    assert.match(res.error, /text\/html/, 'and it says what Drive stored instead');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a Doc that exports as nothing is a failure too', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-empty-'));
  try {
    const [page, json] = editionFiles(tmp, ['2026-11-29']);
    const d = fakeDrive({ async exportFileAsText() { return { ok: true, data: { text: '  \n' } }; } });
    const res = await drive.uploadEdition({ files: [page, json], docs: [page], env: ENV }, d);
    assert.equal(res.ok, false);
    assert.match(res.error, /has no text in it/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a page somebody wrote on in Drive does NOT become a Doc of the bare figures', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-written-'));
  try {
    const [page, json] = editionFiles(tmp, ['2026-11-29']);
    const d = fakeDrive();
    // The week as it stood before SC-945: the page in Drive, written on, no Doc.
    await drive.uploadEdition({ files: [page, json], preserveExisting: [page], env: ENV }, d);
    fileNamed(d, '2026-11-29.html')[1].bytes = 9999;

    const res = await drive.uploadEdition({ files: [page, json], preserveExisting: [page], docs: [page], env: ENV }, d);
    assert.equal(res.ok, true, res.error);
    assert.equal(fileNamed(d, '2026-11-29'), undefined, 'a Doc of the bare figures was made beside his writing');
    assert.match(res.docsNotMade[0].reason, /may carry writing this run does not have/, 'and the missing Doc is named, with why');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a half-failed run (page in Drive, unchanged, no Doc yet) still gets its Doc on the re-run', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-halfway-'));
  try {
    const [page, json] = editionFiles(tmp, ['2026-11-29']);
    const d = fakeDrive();
    await drive.uploadEdition({ files: [page, json], preserveExisting: [page], env: ENV }, d);
    const res = await drive.uploadEdition({ files: [page, json], preserveExisting: [page], docs: [page], env: ENV }, d);
    assert.equal(res.ok, true, res.error);
    assert.equal(fileNamed(d, '2026-11-29')[1].mimeType, DOC);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('an edition with a Doc is listed once, by its Doc; a hand-made Doc alone is an edition too', () => {
  const editions = drive.editionsFromListing([
    { id: 'p1', name: '2026-11-29.html', mimeType: 'text/html', webViewLink: 'https://drive/p1' },
    { id: 'd1', name: '2026-11-29', mimeType: DOC, webViewLink: 'https://docs/d1' },
    { id: 'p2', name: '2026-11-22.html', mimeType: 'text/html', webViewLink: 'https://drive/p2' },
    { id: 'd3', name: '2026-11-15', mimeType: DOC },
    { id: 'x', name: '2026-11-08', mimeType: 'text/plain' },
    { id: 'i', name: 'index', mimeType: DOC },
  ]);
  assert.deepEqual(editions.map((e) => e.date), ['2026-11-29', '2026-11-22', '2026-11-15']);
  assert.equal(editions[0].link, 'https://docs/d1', 'the Doc is what opens as a report, so it is the link');
  assert.equal(editions[0].pageLink, 'https://drive/p1');
  assert.equal(editions[1].link, 'https://drive/p2', 'no Doc yet: the page is still linked');
  assert.equal(editions[2].link, 'https://docs.google.com/document/d/d3/edit');
});

test('the Doc name is the page name without .html', () => {
  assert.equal(drive.docNameFor('/tmp/x/2026-11-29.html'), '2026-11-29');
});


// ── SC-945 round 2: the review's send-back ─────────────────────────────────

test('a Doc step that failed, then a re-run with a different-size page, still makes that week\'s Doc', async () => {
  // The exact sequence review named: Monday's Doc step fails on a Drive hiccup;
  // the re-run regenerates the page from live data ("Pull requests open now"
  // moves), so it is a few bytes different. Page-first, that read as "somebody
  // has written on it" and the week never got its Doc.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-retry-'));
  try {
    const [page, json] = editionFiles(tmp, ['2026-12-07']);
    const d = fakeDrive();
    const honest = d.exportFileAsText;
    d.exportFileAsText = async () => ({ ok: false, error: 'Drive hiccup (503)' });
    const args = { files: [page, json], preserveExisting: [page], docs: [page], indexFrom: listIndex, env: ENV };

    const first = await drive.uploadEdition(args, d);
    assert.equal(first.ok, false, 'a failed Doc step is a failure');
    assert.match(first.error, /moved to Drive's trash/, 'the half-made Doc was cleared, and the failure says so');
    assert.equal(fileNamed(d, '2026-12-07'), undefined, 'a Doc this run could not prove was left for the re-run to keep');
    assert.equal(fileNamed(d, '2026-12-07.html'), undefined,
      'the failed Doc step left a page behind — the re-run would read it as somebody\'s');

    d.exportFileAsText = honest;
    fs.appendFileSync(page, '<p>one more open pull request</p>\n');   // the re-run's live data moved
    const again = await drive.uploadEdition(args, d);
    assert.equal(again.ok, true, again.error);
    assert.deepEqual(again.docsNotMade, [], 'the re-run blamed a person for a machine\'s half-run');
    const docs = [...d.state.files.values()].filter((f) => f.name === '2026-12-07' && f.mimeType === DOC);
    assert.equal(docs.length, 1, 'exactly one Doc for the week — the failed attempt and the re-run did not leave two');
    assert.match(docs[0].text, /one more open pull request/, 'and it is made from the re-run\'s page');
    assert.ok(fileNamed(d, '2026-12-07.html'), 'and the page is there now too');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a non-Doc file named like the Doc is not kept or linked as the report', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-impostor-'));
  try {
    const [page, json] = editionFiles(tmp, ['2026-12-07']);
    const d = fakeDrive();
    const folder = await drive.uploadEdition({ files: [json], env: ENV }, d);   // makes the folder
    d.state.files.set('impostor', { name: '2026-12-07', parent: folder.folderId, bytes: 3, mimeType: 'text/plain', text: 'pdf' });
    d.state.files.set('impostor-index', { name: 'index', parent: folder.folderId, bytes: 3, mimeType: 'text/plain', text: 'old' });

    const res = await drive.uploadEdition({ files: [page, json], preserveExisting: [page], docs: [page], indexFrom: listIndex, env: ENV }, d);
    assert.equal(res.ok, true, res.error);
    assert.ok(!res.preserved.some((f) => f.id === 'impostor'), 'a plain file was kept as if it were the edition Doc');
    const made = res.docs.find((f) => f.name === '2026-12-07');
    assert.ok(made && made.id !== 'impostor', 'a real Google Doc was made');
    assert.equal(d.state.files.get(made.id).mimeType, DOC);
    assert.notEqual(res.index.doc.id, 'impostor-index', 'a plain file named "index" was rewritten as the index Doc');
    assert.equal(d.state.files.get('impostor').text, 'pdf', 'and the plain file itself was left alone');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('an index Doc rewrite that did not land is a failure, even though the old Doc has words', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-staleindex-'));
  try {
    const [p1, j1] = editionFiles(path.join(tmp, 'a'), ['2026-11-29']);
    const [p2, j2] = editionFiles(path.join(tmp, 'b'), ['2026-12-07']);
    const d = fakeDrive();
    assert.equal((await drive.uploadEdition({ files: [p1, j1], preserveExisting: [p1], docs: [p1], indexFrom: listIndex, env: ENV }, d)).ok, true);
    const [indexId] = fileNamed(d, 'index');
    const honest = d.updateFileMedia;
    d.updateFileMedia = async (args) => (args.fileId === indexId ? { ok: true, data: { id: indexId } } : honest(args));

    const res = await drive.uploadEdition({ files: [p2, j2], preserveExisting: [p2], docs: [p2], indexFrom: listIndex, env: ENV }, d);
    assert.equal(res.ok, false, 'an index Doc still showing last week was reported as rewritten');
    assert.match(res.error, /2026-12-07/, 'and it names what is missing from it');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('an early failure still carries docs and docsNotMade', async () => {
  const res = await drive.uploadEdition({ files: ['/nowhere/2026-12-07.html'], docs: ['/nowhere/2026-12-07.html'], env: ENV }, fakeDrive());
  assert.equal(res.ok, false);
  assert.deepEqual(res.docs, []);
  assert.deepEqual(res.docsNotMade, []);
});

test('a Doc that could not be trashed either says so, and tells whoever reads it what to delete', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-notrash-'));
  try {
    const [page, json] = editionFiles(tmp, ['2026-12-07']);
    const d = fakeDrive({
      async exportFileAsText() { return { ok: false, error: 'Drive hiccup (503)' }; },
      async trashFile() { return { ok: false, error: 'forbidden' }; },
    });
    const res = await drive.uploadEdition({ files: [page, json], docs: [page], env: ENV }, d);
    assert.equal(res.ok, false);
    assert.match(res.error, /could not be moved to Drive's trash either \(forbidden\)/);
    assert.match(res.error, /delete "2026-12-07"/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a Doc that was ALREADY there is never trashed when its rewrite cannot be proved', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'weekly-doc-keepold-'));
  try {
    const [p1, j1] = editionFiles(path.join(tmp, 'a'), ['2026-11-29']);
    const [p2, j2] = editionFiles(path.join(tmp, 'b'), ['2026-12-07']);
    const d = fakeDrive();
    await drive.uploadEdition({ files: [p1, j1], docs: [p1], indexFrom: listIndex, env: ENV }, d);
    const [indexId] = fileNamed(d, 'index');
    const honest = d.updateFileMedia;
    d.updateFileMedia = async (args) => (args.fileId === indexId ? { ok: true, data: { id: indexId } } : honest(args));
    const res = await drive.uploadEdition({ files: [p2, j2], docs: [p2], indexFrom: listIndex, env: ENV }, d);
    assert.equal(res.ok, false);
    assert.ok(!d.state.calls.includes(`trash:${indexId}`), 'the existing index Doc was trashed');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── SC-1014: the build lane's door onto an edition ────────────────────────


/** A Drive already holding the 2026-12-13 edition, as the Monday run leaves it. */
function driveWithEdition(overrides = {}) {
  const d = fakeDrive({
    async downloadFileBytes(token, id) {
      const f = d.state.files.get(id);
      if (!f) return { ok: false, error: `no such file ${id}` };
      return { ok: true, data: { buffer: Buffer.from(f.text, 'utf8') } };
    },
    ...overrides,
  });
  d.state.folders.set('WR', { name: 'Weekly Reports', parent: 'PARENT' });
  d.state.files.set('page-1', { name: '2026-12-13.html', parent: 'WR', bytes: 4, mimeType: 'text/html', text: 'page' });
  d.state.files.set('data-1', { name: '2026-12-13.data.json', parent: 'WR', bytes: 2, mimeType: 'application/json', text: '{}' });
  d.state.files.set('doc-1', { name: '2026-12-13', parent: 'WR', bytes: 4, mimeType: DOC, text: 'doc text' });
  return d;
}

const FINISHED = '<html><body><h1>Report</h1><p>The ranked five were remarkable this week</p></body></html>';

test('fetchEdition saves the data, the page and the Doc as text, each read from Drive', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ed-fetch-'));
  const res = await drive.fetchEdition({ date: '2026-12-13', dir: tmp, env: ENV }, driveWithEdition());
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(res.saved.map((s) => s.name), ['2026-12-13.data.json', '2026-12-13.html', '2026-12-13.doc.txt']);
  assert.equal(fs.readFileSync(path.join(tmp, '2026-12-13.html'), 'utf8'), 'page');
  assert.equal(fs.readFileSync(path.join(tmp, '2026-12-13.doc.txt'), 'utf8'), 'doc text');
});

test('fetchEdition names the date and the folder when the edition is not in Drive, and creates nothing', async () => {
  const d = driveWithEdition();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ed-fetch-'));
  const res = await drive.fetchEdition({ date: '1999-01-01', dir: tmp, env: ENV }, d);
  assert.equal(res.ok, false);
  assert.match(res.error, /1999-01-01/);
  assert.match(res.error, /Weekly Reports/);
  assert.deepEqual(fs.readdirSync(tmp), []);
  assert.ok(!d.state.calls.some((c) => c.startsWith('upload:') || c.startsWith('createFolder')));
});

test('replaceEditionPage updates the existing page and Doc IN PLACE and never creates a file', async () => {
  const d = driveWithEdition();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ed-put-'));
  const page = path.join(tmp, '2026-12-13.html');
  fs.writeFileSync(page, FINISHED);
  const before = [...d.state.files.keys()].sort();
  const res = await drive.replaceEditionPage({ date: '2026-12-13', pagePath: page, env: ENV }, d);
  assert.equal(res.ok, true, res.error);
  assert.deepEqual([...d.state.files.keys()].sort(), before, 'no file added or removed');
  assert.ok(d.state.calls.includes('update:page-1') && d.state.calls.includes('update:doc-1'), 'given the EXISTING ids');
  assert.ok(!d.state.calls.some((c) => c.startsWith('upload:')), 'never an upload');
  assert.equal(res.doc.id, 'doc-1');
  assert.equal(res.page.id, 'page-1');
});

test('replaceEditionPage fails when the Doc read-back does not show the new text', async () => {
  const d = driveWithEdition({
    async updateFileMedia({ fileId, fileBuffer }) {
      // Drive "accepts" the Doc update but keeps showing the old version.
      if (fileId === 'doc-1') return { ok: true, data: { id: fileId } };
      const f = d.state.files.get(fileId); f.bytes = fileBuffer.length; f.text = fileBuffer.toString('utf8');
      return { ok: true, data: { id: fileId } };
    },
  });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ed-put-'));
  const page = path.join(tmp, 'p.html');
  fs.writeFileSync(page, FINISHED);
  const res = await drive.replaceEditionPage({ date: '2026-12-13', pagePath: page, env: ENV }, d);
  assert.equal(res.ok, false);
  assert.match(res.error, /older version|does not show/);
});

test('replaceEditionPage fails when the page read-back size differs', async () => {
  const d = driveWithEdition({
    async updateFileMedia({ fileId }) { return { ok: true, data: { id: fileId } }; }, // nothing stored
  });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ed-put-'));
  const page = path.join(tmp, 'p.html');
  fs.writeFileSync(page, FINISHED);
  const res = await drive.replaceEditionPage({ date: '2026-12-13', pagePath: page, env: ENV }, d);
  assert.equal(res.ok, false);
  assert.match(res.error, /did not land whole/);
});

test('replaceEditionPage refuses an empty page and the empty narrative slot, writing nothing', async () => {
  const d = driveWithEdition();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ed-put-'));
  const empty = path.join(tmp, 'empty.html');
  fs.writeFileSync(empty, '  <html><body> </body></html> ');
  const slot = path.join(tmp, 'slot.html');
  fs.writeFileSync(slot, `<p>${drive.EMPTY_NARRATIVE_MARKER}. More text.</p>`);
  for (const pagePath of [empty, slot]) {
    const res = await drive.replaceEditionPage({ date: '2026-12-13', pagePath, env: ENV }, d);
    assert.equal(res.ok, false);
    assert.equal(res.refused, true);
  }
  assert.ok(!d.state.calls.length, 'Drive was never touched');
});

test('replaceEditionPage on a missing edition errors naming the date and creates nothing', async () => {
  const d = driveWithEdition();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ed-put-'));
  const page = path.join(tmp, 'p.html');
  fs.writeFileSync(page, FINISHED);
  const res = await drive.replaceEditionPage({ date: '1999-01-01', pagePath: page, env: ENV }, d);
  assert.equal(res.ok, false);
  assert.match(res.error, /1999-01-01/);
  assert.ok(!d.state.calls.some((c) => c.startsWith('upload:') || c.startsWith('update:')));
});

test('replaceEditionPage passes when the page ends in HTML entities and the Doc export shows the real characters', async () => {
  const d = driveWithEdition({
    async updateFileMedia({ fileId, fileBuffer }) {
      const f = d.state.files.get(fileId);
      f.bytes = fileBuffer.length;
      // A real Doc export shows the characters, not the entities, and no tags.
      f.text = fileId === 'doc-1'
        ? fileBuffer.toString('utf8').replace(/<[^>]*>/g, ' ').replace(/&rsquo;/g, '’').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#8217;/g, '’')
        : fileBuffer.toString('utf8');
      return { ok: true, data: { id: fileId } };
    },
  });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ed-put-'));
  const page = path.join(tmp, 'p.html');
  fs.writeFileSync(page, '<p>Ranked by area labels rather than the script&rsquo;s area labels &amp; Mountain&nbsp;time.&#8217;s</p>');
  const res = await drive.replaceEditionPage({ date: '2026-12-13', pagePath: page, env: ENV }, d);
  assert.equal(res.ok, true, res.error);
});
