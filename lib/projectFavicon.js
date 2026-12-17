'use strict';

const { fetchFromSourceUrl } = require('./assetImageBytes');
const { vetMedia, sendSafeFile } = require('./safeFileResponse');

const DEFAULT_FAVICON_PATH = '/images/favicon_alphire_512x512.png';

function safeText(value) {
  return String(value || '').trim();
}

function getProjectFaviconUrl(project) {
  return safeText(project?.faviconDataUrl || project?.favicon_data_url);
}

function faviconVersionKey(project) {
  const id = safeText(project?.id);
  const url = getProjectFaviconUrl(project);
  if (!id || !url) return '';
  return `${id}_${url.length}_${url.slice(-32)}`;
}

function buildPublicFaviconHref(project) {
  const version = encodeURIComponent(faviconVersionKey(project));
  const projectId = encodeURIComponent(safeText(project?.id));
  if (!version || !projectId) return DEFAULT_FAVICON_PATH;
  return `/api/public/favicon?projectId=${projectId}&v=${version}`;
}

function buildAdminFaviconHref(project) {
  const projectId = safeText(project?.id);
  const version = encodeURIComponent(faviconVersionKey(project));
  if (!projectId || !version) return DEFAULT_FAVICON_PATH;
  return `/api/projects/active/favicon?project=${encodeURIComponent(projectId)}&v=${version}`;
}

function buildFaviconHeadTags(project) {
  const href = buildPublicFaviconHref(project);
  return [
    `<link rel="icon" href="${href}" />`,
    `<link rel="shortcut icon" href="${href}" />`,
    `<link rel="apple-touch-icon" href="${href}" />`,
  ].join('\n  ');
}

function redirectFavicon(res, location, cacheControl) {
  res.writeHead(302, {
    Location: location,
    'Cache-Control': cacheControl || 'public, max-age=300, stale-while-revalidate=3600',
  });
  res.end();
}

async function writeProjectFaviconResponse(res, project, options = {}) {
  const cacheControl = options.cacheControl || 'public, max-age=3600, stale-while-revalidate=86400';
  const fetchSource = options.fetchSource || fetchFromSourceUrl;
  const faviconUrl = getProjectFaviconUrl(project);
  if (!faviconUrl) {
    redirectFavicon(res, DEFAULT_FAVICON_PATH, cacheControl);
    return { ok: true, served: 'default-redirect' };
  }

  // Never a redirect to an address somebody typed: that made our own domain an
  // open redirect. An outside address is fetched here (public addresses only,
  // checked at every step) and sent as a vetted picture, or the default is.
  const image = await fetchSource(faviconUrl);
  if (!image.ok || !image.data?.buffer) {
    redirectFavicon(res, DEFAULT_FAVICON_PATH, cacheControl);
    return { ok: true, served: 'default-fallback' };
  }

  const verdict = vetMedia(image.data.contentType || 'image/png', image.data.buffer);
  if (!verdict.ok || !String(verdict.contentType).startsWith('image/')) {
    redirectFavicon(res, DEFAULT_FAVICON_PATH, cacheControl);
    return { ok: true, served: 'default-unsafe' };
  }

  const sent = sendSafeFile(res, {
    contentType: verdict.contentType,
    buffer: image.data.buffer,
    filename: 'favicon',
    cacheControl,
    headOnly: Boolean(options.headOnly),
  });
  return { ok: sent, served: options.headOnly ? 'head' : 'bytes' };
}

module.exports = {
  DEFAULT_FAVICON_PATH,
  getProjectFaviconUrl,
  faviconVersionKey,
  buildPublicFaviconHref,
  buildAdminFaviconHref,
  buildFaviconHeadTags,
  writeProjectFaviconResponse,
};
