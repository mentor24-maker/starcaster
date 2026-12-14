'use strict';

/**
 * Put a weekly report edition in Google Drive — Projects › Starcaster ›
 * Weekly Reports — and READ IT BACK before calling that a success.
 *
 * WHY (task 86bc0nbwq). The report used to publish itself by committing into
 * docs/reports/ and opening a pull request, which meant every run dirtied the
 * checkout it ran from and switched off that machine's self-update. Dane,
 * 2026-09-14: "It shouldn't be saved to the Mini. It should either be saved to
 * the MacBook and/or Google Drive in the Projects/Starcaster folder in a
 * dedicated sub-folder."
 *
 * THE READ-BACK IS THE POINT, not decoration. Every other silent-success
 * incident in this repo has the same shape — a write that reported 200 and
 * changed nothing (CLAUDE.md landmine 15, DOCTRINE §5.21). An upload is exactly
 * that shape: Drive answers 200 with a file id, and the id alone does not say
 * the bytes arrived. So after every upload this asks Drive for the file it just
 * wrote and compares the size Drive reports with the size on disk. A mismatch
 * is a FAILURE, not a warning.
 *
 * THE CLIENT IS INJECTED so the whole thing is testable without a network, a
 * token, or Dane's Google account. `uploadEdition({ ... }, fakeDrive)` drives
 * every branch below; the default is the real lib/googleDrive.js.
 *
 * TWO THINGS IT DELIBERATELY WILL NOT DO (round 1 of 86bc0nbwq).
 *
 * It will not overwrite a page somebody has written on. `preserveExisting`
 * names the files that are a PERSON'S once they exist — the edition page, which
 * the narrative ticket tells Dane to download, write on and put back under the
 * same name. A re-run of an already-narrated week would otherwise replace his
 * writing with the bare figures and report success. Re-running a Monday is a
 * real case (a run that failed halfway gets run again), so this is not a corner:
 * the machine-owned files beside it — the .data.json and the index — are still
 * updated in place, which is what a half-failed run actually needs.
 *
 * It will not build the index from the LOCAL folder. The index is rendered from
 * what is actually IN the Drive folder (`indexFrom`), because the local staging
 * folder is not the record: move `weekly-report` to another machine — a one-line
 * edit in lib/nodeRoles.js, explicitly supported — and that machine's folder
 * holds one edition, so an index built from it would list one edition while
 * every earlier one sat in Drive unlisted. Any tidy of the local folder does the
 * same. And the links it renders are Drive's own file links: a relative
 * `href="2026-09-14.html"` resolves to nothing when the page is opened from
 * Drive, which is the only place this page is ever opened.
 */

/*
 * GOOGLE DOCS BESIDE THE PAGES (SC-945). Drive cannot show an `.html` file as a
 * web page: opened there, it is its own source code. Dane, 2026-11-30: "These
 * pages are rendered as HTML markup in Google docs. They either need to be
 * Google docs formatted, or be html files that render properly in a browser,
 * not word docs of HTML code." So each edition is ALSO made into a Google Doc
 * named by its date alone (`2026-11-29`), converted by Drive from the same HTML,
 * and so is the index (`index`). The `.html` stays: it is what the re-run
 * protection reads, and the `.data.json` beside it is untouched.
 *
 * The edition Doc is a person's once it exists, exactly like the page — the
 * narrative is written in it now — so a re-run leaves it alone and names it.
 * The index Doc is the machine's and is rewritten in place, keeping its link.
 *
 * A Doc has no byte size, so the read-back is different but no weaker: Drive
 * must call the file a Google Doc, and exporting it as text must give words.
 */

const fs = require('node:fs');
const path = require('node:path');

/**
 * Projects › Starcaster on the mentor24@gmail.com account.
 * https://drive.google.com/drive/folders/1cnnlchiXlFQj_D_iv-x0mj1P1TGqP8KC
 *
 * A folder id is not a secret — it is in the ticket, and it names a place
 * rather than granting access to it — so it is committed rather than being a
 * Doppler value nobody can see. A SECOND folder called "Starcaster" exists on
 * mentorofaio@gmail.com and is not under Projects: not this one.
 */
const DEFAULT_PARENT_FOLDER_ID = '1cnnlchiXlFQj_D_iv-x0mj1P1TGqP8KC';
const DEFAULT_SUBFOLDER = 'Weekly Reports';

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const DOC_MIME = 'application/vnd.google-apps.document';

/**
 * The filename pattern an edition page has, in one place.
 *
 * The index is built by asking Drive what is in the folder, so this is what
 * separates an edition from everything else living beside it — the .data.json
 * files, the index itself, and anything a person drops in there.
 */
const EDITION_NAME = /^(\d{4}-\d{2}-\d{2})\.html$/;
const INDEX_NAME = 'index.html';

/** An edition's Google Doc is named by its date alone (SC-945). */
const EDITION_DOC_NAME = /^(\d{4}-\d{2}-\d{2})$/;
const INDEX_DOC_NAME = 'index';

/** The Google Doc an HTML file becomes: `2026-11-29.html` → `2026-11-29`. */
function docNameFor(fileName) {
  return path.basename(String(fileName || '')).replace(/\.html?$/i, '');
}

/**
 * Turn a Drive folder listing into the editions an index should list, newest
 * first, each carrying the link that actually opens it in Drive.
 *
 * Pure, and exported, so the ordering and the filtering are testable without a
 * Drive at all.
 */
function editionsFromListing(files = []) {
  // One entry per DATE. Since SC-945 a week can have two files — the page and
  // its Google Doc — and the index links the Doc when there is one, because the
  // Doc is what opens as a report in Drive. A week that only has a page (or
  // only a Doc, made by hand) is still an edition.
  const byDate = new Map();
  const linkOf = (f) => f.webViewLink || (f.id ? `https://drive.google.com/file/d/${f.id}/view` : '');
  for (const f of files) {
    const name = String(f && f.name || '');
    const page = EDITION_NAME.exec(name);
    const doc = !page && f && f.mimeType === DOC_MIME ? EDITION_DOC_NAME.exec(name) : null;
    if (!page && !doc) continue;
    const date = (page || doc)[1];
    const entry = byDate.get(date) || { date, file: '', link: '', pageLink: '', docLink: '' };
    if (page) {
      entry.file = name;
      entry.pageLink = linkOf(f);
    } else {
      entry.docLink = f.webViewLink || (f.id ? `https://docs.google.com/document/d/${f.id}/edit` : '');
    }
    byDate.set(date, entry);
  }
  return [...byDate.values()]
    .map((e) => ({ ...e, file: e.file || `${e.date}.html`, link: e.docLink || e.pageLink }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

function mimeTypeFor(filePath) {
  if (/\.html?$/i.test(filePath)) return 'text/html';
  if (/\.json$/i.test(filePath)) return 'application/json';
  return 'application/octet-stream';
}

function driveConfig(env = process.env) {
  return {
    parentFolderId: String(env.WEEKLY_REPORT_DRIVE_FOLDER_ID || '').trim() || DEFAULT_PARENT_FOLDER_ID,
    subfolder: String(env.WEEKLY_REPORT_DRIVE_SUBFOLDER || '').trim() || DEFAULT_SUBFOLDER,
  };
}

/**
 * Turn a failed step into the sentence the Monday log and the bus will carry.
 *
 * Kept separate, and pure, because the ONE message an unattended job produces
 * is the whole of what a person gets to act on. `invalid_grant` on its own has
 * cost this repo hours; "the sign-in has expired and only Dane can renew it"
 * has not.
 */
function explainFailure(step, error) {
  const raw = String(error || 'no reason given');
  if (/invalid_grant|Token has been expired|revoked/i.test(raw)) {
    return `Google has stopped accepting the saved Drive sign-in (${raw}). Nothing this `
      + 'machine can do renews it: it takes a browser login on the mentor24@gmail.com '
      + 'account to mint a new refresh token (scripts/get_google_drive_refresh_token.cjs), '
      + 'which is Dane\'s step.';
  }
  if (/not configured/i.test(raw)) {
    return `Google Drive is not set up on this machine (${raw}). The report was written `
      + 'locally and uploaded nowhere.';
  }
  return `${step} failed: ${raw}`;
}

/**
 * Upload one edition.
 *
 * files            — absolute paths. Missing ones are skipped and NAMED in the
 *                    result; a file that silently was not there is how
 *                    "uploaded" starts meaning less than it says.
 * preserveExisting — basenames that belong to a PERSON once they exist. If
 *                    Drive already has one, it is left exactly as it is and
 *                    named in `preserved`. See the header.
 * indexFrom        — optional `(editions) => html`. When given, the folder is
 *                    listed AFTER the uploads and index.html is rendered from
 *                    what is really there, then uploaded — and made into the
 *                    `index` Google Doc too. Without it no index is written.
 * docs             — HTML files (absolute paths, among `files`) to ALSO make
 *                    into Google Docs named by the file minus `.html`. Each is
 *                    a person's once it exists: never rewritten (SC-945).
 *
 * Returns { ok, folderId, folderLink, uploaded: [{ name, id, link, bytes }],
 *           docs: [{ name, id, link, chars }],
 *           preserved: [{ name, id, link, kind }], docsNotMade: [{ name, reason }],
 *           skipped: [...], index, error }.
 */
async function uploadEdition({
  files = [],
  preserveExisting = [],
  indexFrom = null,
  docs: docSources = [],
  env = process.env,
} = {}, drive = require('./googleDrive.js')) {
  const cfg = driveConfig(env);

  // EVERY exit carries the whole documented shape, so a caller reading
  // `result.docs` or `result.docsNotMade` off a failure never meets undefined.
  const early = (error) => ({ ok: false, uploaded: [], docs: [], preserved: [], docsNotMade: [], skipped, index: null, error });

  const present = [];
  const skipped = [];
  for (const file of files) {
    if (file && fs.existsSync(file)) present.push(file);
    else if (file) skipped.push(path.basename(file));
  }
  if (!present.length) {
    return early('there was nothing on disk to upload');
  }

  const auth = await drive.getAccessToken();
  if (!auth.ok) return early(explainFailure('signing in to Google Drive', auth.error));
  const token = auth.data.accessToken;

  // THE PARENT IS CONFIRMED BEFORE ANYTHING IS WRITTEN. A folder id that has
  // been deleted, renamed away or never shared with this account would
  // otherwise surface as a create-folder failure halfway through, and "could
  // not create Weekly Reports" sends whoever reads it to the wrong question.
  const parent = await drive.getFileMetadata(token, cfg.parentFolderId);
  if (!parent.ok) {
    return early(`the Drive folder this report is meant to live in (${cfg.parentFolderId}) could not be `
      + `opened by the account this machine signs in as: ${parent.error}`);
  }
  if (parent.data.mimeType !== FOLDER_MIME) {
    return early(`${cfg.parentFolderId} is not a folder — Drive calls it a ${parent.data.mimeType}`);
  }

  let folderId;
  const existing = await drive.findFolderByName(token, cfg.parentFolderId, cfg.subfolder);
  if (!existing.ok) return early(explainFailure(`looking for "${cfg.subfolder}"`, existing.error));
  if (existing.data) {
    folderId = existing.data.id;
  } else {
    const made = await drive.createFolder(token, cfg.parentFolderId, cfg.subfolder);
    if (!made.ok) return early(explainFailure(`creating "${cfg.subfolder}"`, made.error));
    folderId = made.data.id;
  }

  const uploaded = [];
  const preserved = [];

  /**
   * Write one file's bytes into the folder and prove they arrived.
   *
   * A function because the index is written the same way as every edition file
   * and must be checked the same way — an index that "uploaded" and did not
   * land is a folder of editions nothing lists.
   */
  const put = async (name, buffer, mimeType) => {
    // Same name, same file. Re-running a Monday — which happens, because a run
    // that failed halfway gets run again — must not leave two editions side by
    // side with no way to tell which is current.
    const found = await drive.findFileByName(token, folderId, name);
    if (!found.ok) return { ok: false, error: explainFailure(`looking for ${name} in Drive`, found.error) };

    const written = found.data
      ? await drive.updateFileMedia({ token, fileId: found.data.id, mimeType, fileBuffer: buffer })
      : await drive.uploadFile({ token, folderId, fileName: name, mimeType, fileBuffer: buffer });
    if (!written.ok) return { ok: false, error: explainFailure(`uploading ${name}`, written.error) };

    const id = written.data && written.data.id;
    if (!id) {
      return { ok: false, error: `Drive accepted ${name} but named no file id, so there is nothing to check` };
    }

    // READ IT BACK. See the header: a 200 is not evidence the bytes landed.
    const back = await drive.getFileMetadata(token, id);
    if (!back.ok) return { ok: false, error: `${name} was uploaded but could not be read back: ${back.error}` };
    const reported = Number(back.data.size);
    if (!Number.isFinite(reported) || reported !== buffer.length) {
      return {
        ok: false,
        error: `${name} is ${buffer.length} bytes here and Drive reports ${back.data.size === undefined ? 'no size at all' : `${back.data.size} bytes`} `
          + 'for the file it says it stored — the upload did not land whole',
      };
    }

    return { ok: true, entry: { name, id, link: back.data.webViewLink || null, bytes: buffer.length } };
  };

  /**
   * Make (or refresh) a Google Doc from HTML and prove Drive made a document.
   *
   * `preserve` — the Doc is a person's once it exists: left alone, and named.
   * Otherwise an existing Doc is rewritten in place, keeping its id and link.
   * `mustContain` — words this run's Doc has and the one it replaces may not.
   * Rewriting a Doc in place is "proved" by type and text only if the text is
   * checked for THIS run's content: the old Doc is already a Doc with words.
   */
  const findDoc = async (name) => {
    // Google Docs only. A plain file a person dropped in as "2026-12-07" or
    // "index" is not the report, and must not be kept or linked as if it were.
    const found = await drive.findFileByName(token, folderId, name, { mimeType: DOC_MIME });
    if (found.ok && found.data && found.data.mimeType && found.data.mimeType !== DOC_MIME) {
      return { ok: true, data: null };
    }
    return found;
  };

  const putDoc = async (name, html, { preserve, mustContain = [] }) => {
    const found = await findDoc(name);
    if (!found.ok) return { ok: false, error: explainFailure(`looking for the Google Doc "${name}" in Drive`, found.error) };
    if (found.data && preserve) {
      return { ok: true, preserved: { name, id: found.data.id, link: found.data.webViewLink || null, kind: 'doc' } };
    }

    const buffer = Buffer.from(html, 'utf8');
    const written = found.data
      ? await drive.updateFileMedia({ token, fileId: found.data.id, mimeType: 'text/html', fileBuffer: buffer })
      : await drive.uploadFile({ token, folderId, fileName: name, mimeType: 'text/html', driveMimeType: DOC_MIME, fileBuffer: buffer });
    if (!written.ok) return { ok: false, error: explainFailure(`making the Google Doc "${name}"`, written.error) };
    const id = written.data && written.data.id;
    if (!id) return { ok: false, error: `Drive accepted the Google Doc "${name}" but named no file id, so there is nothing to check` };

    // A DOC THIS RUN MADE AND COULD NOT PROVE GOES TO THE TRASH before the
    // failure is reported. Left in place, the re-run would find it and keep it
    // as somebody's — the same false "a person owns this" the Doc-first order
    // exists to prevent. Trash, not delete: Drive keeps it for 30 days. A Doc
    // that was already there is never touched here.
    const bad = async (error) => {
      if (found.data) return { ok: false, error };
      const trashed = typeof drive.trashFile === 'function'
        ? await drive.trashFile(token, id)
        : { ok: false, error: 'this Drive client cannot move files to the trash' };
      return {
        ok: false,
        error: trashed.ok
          ? `${error}. The half-made Doc was moved to Drive's trash, so a re-run starts clean`
          : `${error}. It could not be moved to Drive's trash either (${trashed.error}), so delete "${name}" `
            + 'from the Weekly Reports folder before running again, or the re-run will keep it',
      };
    };

    // READ IT BACK. A Doc has no size, so: Drive must call it a Doc, and it
    // must have words in it. Either missing means the conversion did not happen.
    const back = await drive.getFileMetadata(token, id);
    if (!back.ok) return bad(`the Google Doc "${name}" was made but could not be read back: ${back.error}`);
    if (back.data.mimeType !== DOC_MIME) {
      return bad(`"${name}" was meant to become a Google Doc, but Drive stored it as `
        + `${back.data.mimeType || 'no type at all'} — the conversion did not happen, so it would open as code`);
    }
    const exported = await drive.exportFileAsText(token, id);
    if (!exported.ok) return bad(`the Google Doc "${name}" was made but could not be exported to check it: ${exported.error}`);
    const text = String(exported.data && exported.data.text || '').trim();
    if (!text) {
      return bad(`the Google Doc "${name}" is in Drive but has no text in it — the conversion produced an empty document`);
    }
    const missing = mustContain.filter((w) => w && !text.includes(w));
    if (missing.length) {
      return bad(`the Google Doc "${name}" was ${found.data ? 'rewritten' : 'made'} but its text does not include `
        + `${missing.join(', ')} — Drive is still showing an older version, so it was not updated`);
    }
    return { ok: true, entry: { name, id, link: back.data.webViewLink || null, chars: text.length } };
  };

  const protectedNames = new Set((preserveExisting || []).filter(Boolean).map((f) => path.basename(f)));
  const madeDocs = [];
  const docsNotMade = [];
  const fail = (error) => ({ ok: false, uploaded, docs: madeDocs, preserved, docsNotMade, skipped, index: null, error });

  // WHICH FILES ARE ALREADY SOMEBODY'S. Decided first, written nothing yet.
  // A FILE THAT IS SOMEBODY'S IS NOT OVERWRITTEN — see the header: the edition
  // page is where the narrative used to be written, and a re-run replacing it
  // with the bare figures would report success while destroying the one thing
  // on the page nothing else can reproduce.
  const toUpload = [];
  for (const file of present) {
    const name = path.basename(file);
    if (protectedNames.has(name)) {
      const already = await drive.findFileByName(token, folderId, name, { withSize: true });
      if (!already.ok) return fail(explainFailure(`looking for ${name} in Drive`, already.error));
      if (already.data) {
        const bytes = already.data.size === undefined || already.data.size === null ? null : Number(already.data.size);
        preserved.push({ name, id: already.data.id, link: already.data.webViewLink || null, kind: 'file', bytes });
        continue;
      }
    }
    toUpload.push(file);
  }

  // THE EDITION'S GOOGLE DOC (SC-945) — made BEFORE the page is uploaded.
  //
  // The order is the fix for round 1's send-back. Page first meant a Doc step
  // that failed (a Drive hiccup on the convert or the export) left the page in
  // Drive with no Doc; the re-run regenerated the page from live data, a few
  // bytes different, and read the difference as "somebody has written on it" —
  // naming a person for a machine's half-run and never making that week's Doc.
  // Doc first, a failed Doc leaves nothing behind and the re-run starts clean;
  // a page step that fails after it leaves a Doc the re-run keeps, which is
  // right, because the Doc is where the narrative goes.
  for (const source of (docSources || []).filter(Boolean)) {
    const pageName = path.basename(source);
    const name = docNameFor(pageName);
    if (!present.includes(source)) {
      docsNotMade.push({ name, reason: `${pageName} was not on disk to make it from` });
      continue;
    }
    const html = fs.readFileSync(source, 'utf8');

    // A PAGE ALREADY IN DRIVE THAT IS NOT THIS RUN'S. With the Doc made first,
    // this run's own machine never leaves a page without a Doc, so a kept page
    // with a different size and no Doc is an edition from before SC-945 (or one
    // whose Doc was deleted) — and that page may carry writing this run does
    // not have. A Doc made from here would be the bare figures, so none is made.
    const keptPage = preserved.find((p) => p.kind === 'file' && p.name === pageName);
    if (keptPage && keptPage.bytes !== Buffer.byteLength(html, 'utf8')) {
      const existingDoc = await findDoc(name);
      if (!existingDoc.ok) return fail(explainFailure(`looking for the Google Doc "${name}" in Drive`, existingDoc.error));
      if (existingDoc.data) {
        preserved.push({ name, id: existingDoc.data.id, link: existingDoc.data.webViewLink || null, kind: 'doc' });
      } else {
        docsNotMade.push({
          name,
          reason: `${pageName} is already in Drive with no Google Doc beside it, and it is not this run's page `
            + `(${keptPage.bytes === null ? 'Drive gives no size for it' : `${keptPage.bytes} bytes there`}, `
            + `${Buffer.byteLength(html, 'utf8')} bytes here), so it may carry writing this run does not have; `
            + 'a Doc made from this run would be the bare figures. Make the Doc from the page in Drive instead.',
        });
      }
      continue;
    }

    const res = await putDoc(name, html, { preserve: true });
    if (!res.ok) return fail(res.error);
    if (res.preserved) preserved.push(res.preserved);
    else madeDocs.push(res.entry);
  }

  for (const file of toUpload) {
    const res = await put(path.basename(file), fs.readFileSync(file), mimeTypeFor(file));
    if (!res.ok) return fail(res.error);
    uploaded.push(res.entry);
  }

  // THE INDEX IS RENDERED FROM DRIVE, NOT FROM DISK. See the header: the local
  // folder is one machine's staging area and is not the record of what has been
  // published.
  let index = null;
  if (typeof indexFrom === 'function') {
    const listing = await drive.listFilesInFolder(token, folderId);
    if (!listing.ok) {
      return fail(`the edition files are in Drive but the folder could not be listed, so the index would `
        + `have dropped every edition it could not see: ${listing.error}`);
    }
    const editions = editionsFromListing(listing.data);
    const html = indexFrom(editions);
    const res = await put(INDEX_NAME, Buffer.from(html, 'utf8'), 'text/html');
    if (!res.ok) return fail(res.error);
    uploaded.push(res.entry);

    // The index as a Google Doc too — the machine's, so rewritten in place.
    // Its read-back checks for every date it lists: the old index Doc is also
    // a Doc with words in it, so type and text alone would pass a rewrite that
    // never landed.
    const docRes = await putDoc(INDEX_DOC_NAME, html, { preserve: false, mustContain: editions.map((e) => e.date) });
    if (!docRes.ok) return fail(docRes.error);
    madeDocs.push(docRes.entry);
    index = { ...res.entry, editions: editions.length, doc: docRes.entry };
  }

  return {
    ok: true,
    folderId,
    folderLink: `https://drive.google.com/drive/folders/${folderId}`,
    uploaded,
    docs: madeDocs,
    preserved,
    docsNotMade,
    skipped,
    index,
    error: null,
  };
}

/** The text the figures run leaves where the narrative goes (scripts/builder/weeklyReport.js). */
const EMPTY_NARRATIVE_MARKER = 'Not written yet. This page is the figures';

/**
 * Find one EXISTING edition in Drive: its folder, page, Doc and data file.
 * Never creates anything — an edition that is not there is an error naming the
 * date (SC-1014). `needed` lists which of 'page' | 'doc' | 'data' must exist.
 */
async function locateEdition(date, needed, env, drive) {
  const cfg = driveConfig(env);
  const auth = await drive.getAccessToken();
  if (!auth.ok) return { ok: false, error: explainFailure('signing in to Google Drive', auth.error) };
  const token = auth.data.accessToken;

  const folder = await drive.findFolderByName(token, cfg.parentFolderId, cfg.subfolder);
  if (!folder.ok) return { ok: false, error: explainFailure(`looking for "${cfg.subfolder}"`, folder.error) };
  if (!folder.data) {
    return { ok: false, error: `edition ${date} is not in Drive: there is no "${cfg.subfolder}" folder under ${cfg.parentFolderId}` };
  }
  const folderId = folder.data.id;

  const names = { page: `${date}.html`, data: `${date}.data.json`, doc: date };
  const found = {};
  const missing = [];
  for (const kind of needed) {
    const res = kind === 'doc'
      ? await drive.findFileByName(token, folderId, names.doc, { mimeType: DOC_MIME })
      : await drive.findFileByName(token, folderId, names[kind]);
    if (!res.ok) return { ok: false, error: explainFailure(`looking for ${names[kind]} in Drive`, res.error) };
    if (!res.data || (kind === 'doc' && res.data.mimeType && res.data.mimeType !== DOC_MIME)) missing.push(kind === 'doc' ? `the Google Doc "${date}"` : names[kind]);
    else found[kind] = res.data;
  }
  if (missing.length) {
    return { ok: false, error: `edition ${date} is not complete in the "${cfg.subfolder}" folder (${cfg.parentFolderId}): missing ${missing.join(', ')}` };
  }
  return { ok: true, token, folderId, found, names };
}

/**
 * Download an edition's three files into `dir`: <date>.data.json, <date>.html
 * and <date>.doc.txt (the Doc exported as text). Reads nothing it cannot save.
 * Returns { ok, saved: [{ name, path, bytes }], error }.
 */
async function fetchEdition({ date, dir, env = process.env } = {}, drive = require('./googleDrive.js')) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return { ok: false, saved: [], error: 'a date like 2026-12-13 is required' };
  if (!dir) return { ok: false, saved: [], error: 'a folder to save into is required' };
  const loc = await locateEdition(date, ['data', 'page', 'doc'], env, drive);
  if (!loc.ok) return { ok: false, saved: [], error: loc.error };
  const { token, found } = loc;

  fs.mkdirSync(dir, { recursive: true });
  const saved = [];
  const save = (name, buffer) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, buffer);
    const bytes = fs.statSync(file).size;
    if (bytes !== buffer.length) throw new Error(`${name}: wrote ${bytes} bytes, expected ${buffer.length}`);
    saved.push({ name, path: file, bytes });
  };
  try {
    for (const [kind, name] of [['data', `${date}.data.json`], ['page', `${date}.html`]]) {
      const got = await drive.downloadFileBytes(token, found[kind].id);
      if (!got.ok) return { ok: false, saved, error: explainFailure(`downloading ${name}`, got.error) };
      save(name, got.data.buffer);
    }
    const text = await drive.exportFileAsText(token, found.doc.id);
    if (!text.ok) return { ok: false, saved, error: explainFailure(`exporting the Google Doc "${date}"`, text.error) };
    save(`${date}.doc.txt`, Buffer.from(String(text.data && text.data.text || ''), 'utf8'));
  } catch (err) {
    return { ok: false, saved, error: `could not save into ${dir}: ${err.message}` };
  }
  return { ok: true, saved, error: null };
}

/**
 * Put a finished page over an EXISTING edition's .html and Google Doc, in
 * place (same file ids, so every link survives), and read both back. Never
 * creates a file and never deletes one: if Drive refuses an in-place update
 * this stops and says so.
 * Returns { ok, page: { id, link, bytes }, doc: { id, link, chars }, error }.
 */
const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201D', ldquo: '\u201C',
  ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', middot: '\u00B7', bull: '\u2022',
  times: '\u00D7', eacute: '\u00E9', copy: '\u00A9', deg: '\u00B0',
};

/** HTML entities to the characters a Google Doc export shows. An entity we do not know is left whole and its word is dropped from the probe. */
function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, body) => {
    try {
      if (body[0] === '#') {
        const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return code === 160 ? ' ' : String.fromCodePoint(code);
      }
    } catch (e) { return m; }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body.toLowerCase()) ? NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] : m;
  });
}

async function replaceEditionPage({ date, pagePath, env = process.env } = {}, drive = require('./googleDrive.js')) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return { ok: false, error: 'a date like 2026-12-13 is required', refused: true };
  if (!pagePath || !fs.existsSync(pagePath)) return { ok: false, error: `the page ${pagePath || '(none given)'} is not on disk`, refused: true };
  const html = fs.readFileSync(pagePath, 'utf8');
  const plain = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').trim();
  if (!plain) return { ok: false, error: `${pagePath} is empty — nothing to put over the edition`, refused: true };
  if (html.includes(EMPTY_NARRATIVE_MARKER)) {
    return { ok: false, error: `${pagePath} still carries the empty "narrative goes here" slot from the figures run — write the narrative first`, refused: true };
  }

  const loc = await locateEdition(date, ['page', 'doc'], env, drive);
  if (!loc.ok) return { ok: false, error: loc.error };
  const { token, found } = loc;
  const buffer = Buffer.from(html, 'utf8');

  const pageWrite = await drive.updateFileMedia({ token, fileId: found.page.id, mimeType: 'text/html', fileBuffer: buffer });
  if (!pageWrite.ok) return { ok: false, error: explainFailure(`replacing ${date}.html`, pageWrite.error) };
  const pageBack = await drive.getFileMetadata(token, found.page.id);
  if (!pageBack.ok) return { ok: false, error: `${date}.html was replaced but could not be read back: ${pageBack.error}` };
  if (Number(pageBack.data.size) !== buffer.length) {
    return { ok: false, error: `${date}.html is ${buffer.length} bytes here and Drive reports ${pageBack.data.size === undefined ? 'no size at all' : `${pageBack.data.size} bytes`} — the replacement did not land whole` };
  }

  const docWrite = await drive.updateFileMedia({ token, fileId: found.doc.id, mimeType: 'text/html', fileBuffer: buffer });
  if (!docWrite.ok) return { ok: false, error: explainFailure(`replacing the Google Doc "${date}"`, docWrite.error) };
  const docBack = await drive.getFileMetadata(token, found.doc.id);
  if (!docBack.ok) return { ok: false, error: `the Google Doc "${date}" was replaced but could not be read back: ${docBack.error}` };
  if (docBack.data.mimeType !== DOC_MIME) {
    return { ok: false, error: `the Google Doc "${date}" is now ${docBack.data.mimeType || 'no type at all'}, not a Google Doc — Drive did not convert the update in place; nothing was deleted or re-created` };
  }
  const exported = await drive.exportFileAsText(token, found.doc.id);
  if (!exported.ok) return { ok: false, error: `the Google Doc "${date}" was replaced but could not be exported to check it: ${exported.error}` };
  const text = String(exported.data && exported.data.text || '');
  // Words from the NEW page that must now be in the Doc: the old Doc is already
  // a Doc with words, so type and "has text" alone would pass an update that
  // never landed.
  const probe = decodeEntities(plain).split(/\s+/).filter((w) => w.length > 3).slice(-8).join(' ');
  // A word still holding an undecoded entity cannot be matched against an export.
  const probeWords = probe.split(' ').filter((w) => w && !/&[#a-z0-9]+;/i.test(w));
  const absent = probeWords.filter((w) => !text.includes(w));
  if (!text.trim() || absent.length) {
    return { ok: false, error: `the Google Doc "${date}" does not show the new page's text${absent.length ? ` (missing: ${absent.join(', ')})` : ''} — Drive is still showing an older version` };
  }
  return {
    ok: true,
    page: { id: found.page.id, link: pageBack.data.webViewLink || null, bytes: buffer.length },
    doc: { id: found.doc.id, link: docBack.data.webViewLink || null, chars: text.length },
    error: null,
  };
}

module.exports = {
  EMPTY_NARRATIVE_MARKER,
  fetchEdition,
  replaceEditionPage,
  DEFAULT_PARENT_FOLDER_ID,
  DEFAULT_SUBFOLDER,
  DOC_MIME,
  EDITION_DOC_NAME,
  EDITION_NAME,
  INDEX_DOC_NAME,
  INDEX_NAME,
  docNameFor,
  driveConfig,
  editionsFromListing,
  explainFailure,
  mimeTypeFor,
  uploadEdition,
};
