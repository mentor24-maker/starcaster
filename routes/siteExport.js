'use strict';

/**
 * Site Export API — download a project's site as a WordPress import file
 * built for the Divi theme (lib/wordpressExport.js does the converting).
 *
 *   GET /api/site-export/wordpress/summary   what the file will hold, as JSON
 *   GET /api/site-export/wordpress/download  the file itself: the .xml
 *       (WordPress Importer), or with ?format=wpress the .wpress (All-in-One
 *       WP Migration), which carries every image inside it and is STREAMED —
 *       Delray's is ~95 MB, far past the 4.5 MB a buffered Vercel response
 *       may be (streamed Node responses have no such cap).
 *
 * Both read the ACTIVE project (x-project-id). Staff-only, like Site Import:
 * '/api/site-export' sits in PROJECT_ADMIN_SESSION_DENY_PREFIXES, because the
 * file carries every page and draft post a project has.
 *
 * Read-only: nothing here writes to the database.
 */

const { sendOk, sendErr } = require('./http');
const { requestProjectScope } = require('../lib/requestProjectScope');
const access = require('../lib/siteImportAccess');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const { listPages } = require('../lib/builderPagesStore');
const { listPostsResult, countPosts } = require('../lib/blogPostsStore');
const { buildWordPressExport } = require('../lib/wordpressExport');
const { streamWpressExport } = require('../lib/wpressExport');

const PREFIX = '/api/site-export';

// listPostsResult caps a batch at 100; walk until a short batch. The ceiling is
// a guard against a store that ignores `afterId`, not a real limit. A failed read
// stops the export (SC-1111): it used to look like "no more posts", so the
// file downloaded with posts quietly missing. The posts found are then
// compared with the database's own count.
async function listAllPosts(scope) {
  const all = [];
  // Read in id order, each batch starting after the last id seen, so a post
  // deleted mid-export cannot shift a later batch past one that is still there.
  let afterId = '';
  for (let batchNo = 1; batchNo <= 100; batchNo += 1) {
    const batch = await listPostsResult({ limit: 100, afterId }, scope);
    if (!batch.ok) {
      return { ok: false, status: batch.status || 500, error: `Could not read all the blog posts (${batch.error || 'the database refused'}). Nothing was exported.` };
    }
    const rows = Array.isArray(batch.data) ? batch.data : [];
    all.push(...rows);
    if (rows.length < 100) break;
    afterId = String(rows[rows.length - 1].id);
  }
  const total = await countPosts({}, scope);
  if (!total.ok) {
    return { ok: false, status: total.status || 500, error: `Could not check how many blog posts there are (${total.error}). Nothing was exported.` };
  }
  const distinct = new Set(all.map((p) => p && p.id)).size;
  if (distinct < total.count) {
    return { ok: false, status: 502, error: `Only ${distinct} of ${total.count} blog posts could be read. Nothing was exported; please try again.` };
  }
  if (distinct > total.count) {
    // A post was deleted after it was read (the count is taken last).
    return { ok: false, status: 502, error: 'The blog posts changed while the export ran. Nothing was exported; please try again.' };
  }
  // Back to newest first, the order the file has always had.
  const unique = Array.from(new Map(all.map((p) => [p.id, p])).values());
  const when = (p) => new Date(p.publishedAt || p.createdAt || 0).getTime();
  unique.sort((a, b) => (when(b) - when(a)) || (String(a.id) < String(b.id) ? -1 : 1));
  return { ok: true, posts: unique };
}

function requestOrigin(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!host) return '';
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
    || (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

function siteUrlFor(project, origin) {
  const domain = String(project?.domain || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (domain) return `https://${domain}`;
  for (const candidate of [project?.canonicalUrl, project?.siteUrl, project?.projectUrl, project?.website]) {
    if (/^https?:\/\//i.test(String(candidate || ''))) return String(candidate).replace(/\/+$/, '');
  }
  return origin;
}

async function exportInputFor(req) {
  const scope = requestProjectScope(req);
  const pagesRes = await listPages(5000, { projectId: scope.projectId, userId: scope.userId });
  if (!pagesRes.ok) return { error: pagesRes.error || 'Could not read the pages', status: pagesRes.status || 500 };
  const postsRes = await listAllPosts({ projectId: scope.projectId, userId: scope.userId });
  if (!postsRes.ok) return { error: postsRes.error, status: postsRes.status };
  const posts = postsRes.posts;
  const project = scope.project || {};
  const origin = requestOrigin(req);
  const logo = String(project.logoDataUrl || '');
  return {
    project,
    input: {
      project: {
        name: project.name,
        slug: project.slug,
        description: project.description,
        siteUrl: siteUrlFor(project, origin),
        // A data: URL logo cannot be downloaded by WordPress; leave it out.
        logoUrl: /^https?:\/\//i.test(logo) || logo.startsWith('/') ? logo : '',
      },
      pages: pagesRes.data,
      posts,
      // Site-relative images (/images/...) are served by StarCaster itself.
      assetOrigin: origin,
    },
  };
}

function downloadName(project, generatedAt, ext) {
  const base = String(project.slug || project.name || 'site')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'site';
  return `${base}-wordpress-divi-${String(generatedAt).slice(0, 10)}.${ext}`;
}

async function sendWpress(req, res, built) {
  const startedAt = new Date().toISOString();
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${downloadName(built.project, startedAt, 'wpress')}"`,
    'Cache-Control': 'no-store',
    // Ask any proxy in between not to hold the stream back.
    'X-Accel-Buffering': 'no',
  });
  const write = (chunk) => new Promise((resolve, reject) => {
    if (res.destroyed) return reject(new Error('the browser stopped the download'));
    if (res.write(chunk)) return resolve();
    res.once('drain', resolve);
    res.once('close', () => reject(new Error('the browser stopped the download')));
  });
  try {
    const result = await streamWpressExport(built.input, write);
    for (const miss of result.images.failed) {
      console.warn(`[site-export] .wpress: image left at its StarCaster address (${miss.reason}): ${miss.url}`);
    }
    res.end();
  } catch (err) {
    // The 200 and part of the file are already on the wire, so there is no
    // error envelope to send. Cutting the connection makes the browser report
    // a failed download instead of saving a broken archive as if whole.
    console.error('[site-export] .wpress failed part-way:', err?.message || err);
    res.destroy(err);
  }
}

async function handle(req, res, pathname, method) {
  if (!pathname.startsWith(PREFIX)) return false;
  if (!req.authUser) return sendErr(res, 401, 'Not authenticated', { code: 'AUTH_REQUIRED' }), true;
  if (method !== 'GET') return sendErr(res, 405, 'Method not allowed', { code: 'METHOD_NOT_ALLOWED' }), true;

  const isSummary = pathname === `${PREFIX}/wordpress/summary`;
  const isDownload = pathname === `${PREFIX}/wordpress/download`;
  if (!isSummary && !isDownload) return sendErr(res, 404, 'Unknown Site Export endpoint', { code: 'NOT_FOUND' }), true;

  // Landmine #11: returns true when it has ALREADY sent the 429.
  if (checkEndpointLimit(req, res, 'siteExport.wordpress')) return true;

  const scope = requestProjectScope(req);
  if (!scope.projectId) {
    return sendErr(res, 400, 'An active project is required (x-project-id header)', { code: 'PROJECT_REQUIRED' }), true;
  }

  const may = await access.mayExportProject(req, scope.projectId);
  if (!may.ok) {
    return sendErr(res, may.unreadable ? 503 : 403,
      may.unreadable ? 'Could not check your access to this project. Nothing was exported.' : 'Only a project owner or admin can export this site.',
      { code: may.unreadable ? 'ACCESS_UNKNOWN' : 'FORBIDDEN' }), true;
  }

  const built = await exportInputFor(req);
  if (built.error) return sendErr(res, built.status, built.error), true;

  const format = new URL(req.url || '/', 'http://x').searchParams.get('format') || 'xml';
  if (format !== 'xml' && format !== 'wpress') {
    return sendErr(res, 400, `Unknown export format "${format}" — use xml or wpress`, { code: 'VALIDATION_ERROR' }), true;
  }
  if (isDownload && format === 'wpress') {
    if (!built.input.project.siteUrl) {
      return sendErr(res, 400, 'This project has no site address. Set its Custom Domain or Default URL first.', { code: 'SITE_URL_REQUIRED' }), true;
    }
    await sendWpress(req, res, built);
    return true;
  }

  const { xml, report } = buildWordPressExport(built.input);
  if (isSummary) return sendOk(res, 200, { report, bytes: Buffer.byteLength(xml, 'utf8') }), true;

  const filename = downloadName(built.project, report.generatedAt, 'xml');
  const body = Buffer.from(xml, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'application/xml; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
  return true;
}

module.exports = {
  handle,
  manifest: { id: 'siteExport', label: 'Site Export', prefixes: [PREFIX] },
  // exported for tests
  siteUrlFor,
  listAllPosts,
};
