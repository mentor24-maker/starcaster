/**
 * Drop-in replacement for `fetch` used by the ported Builder components.
 * Rewrites /api/admin/* paths to starcaster's project-scoped endpoints,
 * injects scope/session headers, and re-keys response JSON to the shapes
 * the components expect. Components keep using readAdminJson() unchanged.
 */

import type { AdminMediaItem } from '../admin-media-shared';
import { starcasterScopedHeaders } from './starcaster-app';
import { assetToAdminMediaItem } from './use-gallery-media-library';
import { isAudioFile, isVideoFile, uploadFileToBlob } from '../media-blob-upload';

type JsonObject = Record<string, unknown>;

/** Component-expected key ← API key, re-keyed in response bodies per resource. */
const RESPONSE_KEY_MAPS: Record<string, Array<[string, string]>> = {
  pages: [],
  'cell-modules': [
    ['cellModules', 'modules'],
    ['cellModule', 'module']
  ],
  polls: [['polls', 'data']]
};

const PATH_REWRITES: Array<[RegExp, string, string]> = [
  [/^\/api\/admin\/page-templates(\/|$)/, '/api/builder/page-templates$1', 'page-templates'],
  // Specific landing-pages sub-routes must come before the general pages rewrite.
  [/^\/api\/admin\/pages\/bulk-create-with-model$/, '/api/builder/landing-pages/bulk-create-with-model', 'pages'],
  [/^\/api\/admin\/pages\/populate-from-acquire$/, '/api/builder/landing-pages/populate-from-acquire', 'pages'],
  [/^\/api\/admin\/pages(\/|$)/, '/api/builder/landing-pages$1', 'pages'],
  // Undo a whole shared-section push. Without this rewrite the call falls
  // through to a plain fetch, which misses BOTH the /api/builder prefix and
  // the project-scope headers — a 404 that looks like a missing feature.
  [/^\/api\/admin\/propagation-runs(\/|$)/, '/api/builder/propagation-runs$1', 'propagation-runs'],
  [/^\/api\/admin\/page-snapshots(\/|$)/, '/api/builder/page-snapshots$1', 'page-snapshots'],
  // Publish a named set of pages — what "Save & Publish" on a saved section
  // sends. It needs a rewrite for the same reason propagation-runs above does:
  // an unmapped path falls through to a plain fetch that carries neither the
  // /api/builder prefix nor the project-scope headers, and the 404 that
  // produces looks like a missing feature rather than a missing line here.
  [/^\/api\/admin\/publish(\/|$)/, '/api/builder/publish$1', 'publish'],
  [/^\/api\/admin\/acquire-runs(\/|$)/, '/api/builder/acquire-runs$1', 'acquire-runs'],
  [/^\/api\/admin\/cell-modules(\/|$)/, '/api/builder/modules$1', 'cell-modules'],
  [/^\/api\/admin\/saved-sections(\/|$)/, '/api/builder/saved-sections$1', 'saved-sections'],
  // Read-only: items other projects share with the active one (task 86bcu6t1c).
  [/^\/api\/admin\/shared(\/|$)/, '/api/builder/shared$1', 'shared'],
  [/^\/api\/admin\/products(\/|$)/, '/api/builder/products$1', 'products'],
  [/^\/api\/admin\/themes(\/|$)/, '/api/builder/themes$1', 'themes'],
  // What links to the pages about to be deleted (task 86bcxn69z).
  [/^\/api\/admin\/page-links\/inbound$/, '/api/builder/page-links/inbound', 'pages'],
  [/^\/api\/admin\/polls(\/|$)/, '/api/polls$1', 'polls'],
  // The booking calendar (SC-909). The server serves it at /api/booking, not
  // /api/admin/booking: server-side, an /api/admin path skips project
  // resolution (routes/index.js), so it would have no tenant to filter by.
  [/^\/api\/admin\/booking(\/|$)/, '/api/booking$1', 'booking'],
  // News Headlines preview (SC-1113): reads the feeds in unsaved settings.
  [/^\/api\/admin\/news-headlines$/, '/api/builder/news-headlines', 'news-headlines'],
  // Word cloud "Suggest weights with AI" (SC-1148).
  [/^\/api\/admin\/word-cloud-weights$/, '/api/builder/word-cloud-weights', 'word-cloud-weights'],
  // Word cloud Discovery (SC-1149): the server reads the web pages typed into the panel.
  [/^\/api\/admin\/word-cloud-pages$/, '/api/builder/word-cloud-pages', 'word-cloud-pages'],
  // Word cloud Discovery (SC-1150): the AI searches the web for words related to the cloud's own.
  [/^\/api\/admin\/word-cloud-related$/, '/api/builder/word-cloud-related', 'word-cloud-related']
];

function jsonResponse(body: JsonObject, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function applyResponseKeys(body: JsonObject, resource: string): JsonObject {
  const map = RESPONSE_KEY_MAPS[resource];
  if (!map) return body;
  const next: JsonObject = { ...body };
  for (const [componentKey, apiKey] of map) {
    if (next[componentKey] === undefined && next[apiKey] !== undefined) {
      next[componentKey] = next[apiKey];
    }
  }
  return next;
}

/** Flatten starcaster error envelopes ({ error: { message } }) to a plain string. */
function flattenError(body: JsonObject): JsonObject {
  const err = body.error;
  if (err && typeof err === 'object' && !Array.isArray(err)) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string') {
      return { ...body, error: message };
    }
  }
  return body;
}

async function readFileAsBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function listMedia(): Promise<Response> {
  const response = await fetch('/api/assets', {
    headers: starcasterScopedHeaders(),
    credentials: 'include'
  });
  const body = (await response.json().catch(() => ({}))) as JsonObject;
  if (!response.ok) {
    return jsonResponse(flattenError(body), response.status);
  }
  const assets = (Array.isArray(body.assets) ? body.assets : Array.isArray(body.data) ? body.data : []) as Array<
    Record<string, unknown>
  >;
  const media = assets
    .map(assetToAdminMediaItem)
    .filter((item): item is AdminMediaItem => Boolean(item));
  return jsonResponse({ media, total: media.length, limit: media.length, offset: 0 });
}

async function uploadMedia(init: RequestInit): Promise<Response> {
  const formData = init.body;
  if (!(formData instanceof FormData)) {
    return jsonResponse({ error: 'A media file is required.' }, 400);
  }
  const file = formData.get('file');
  if (!(file instanceof File)) {
    return jsonResponse({ error: 'A media file is required.' }, 400);
  }

  const category = String(formData.get('media_category') ?? '');
  const aspect = String(formData.get('aspect') ?? '');

  if (isVideoFile(file)) return uploadVideoMedia(file, category);
  if (isAudioFile(file)) return uploadVideoMedia(file, category, 'Audio');

  const fileBase64 = await readFileAsBase64(file);
  const response = await fetch('/api/assets/import-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...starcasterScopedHeaders() },
    credentials: 'include',
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || 'image/jpeg',
      fileBase64,
      assetName: file.name,
      category,
      aspect
    })
  });
  const body = (await response.json().catch(() => ({}))) as JsonObject;
  if (!response.ok) {
    return jsonResponse(flattenError(body), response.status);
  }
  const asset = (body.asset ?? (body.data as JsonObject | undefined)?.asset ?? body.data ?? null) as Record<
    string,
    unknown
  > | null;
  const media = asset ? assetToAdminMediaItem(asset) : null;
  if (!media) {
    return jsonResponse({ error: 'Upload succeeded but the asset could not be read back.' }, 500);
  }
  return jsonResponse({ media }, 201);
}

/**
 * A video cannot take import-image (images only, ~7MB), so it goes to Blob and
 * is then recorded as an asset — the route the tenant Media Manager already
 * used. Without this, every Builder "Upload Video" failed with "import-image
 * only accepts image files" (task 86bbwe98a). The size is recorded so the
 * background-video size warning applies to an uploaded clip too.
 */
async function uploadVideoMedia(file: File, category: string, assetType: 'Video' | 'Audio' = 'Video'): Promise<Response> {
  let location = '';
  try {
    location = await uploadFileToBlob(file, assetType);
  } catch (error) {
    return jsonResponse({ error: `Could not upload ${file.name}: ${error instanceof Error ? error.message : 'storage refused it'}` }, 502);
  }
  const response = await fetch('/api/assets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...starcasterScopedHeaders() },
    credentials: 'include',
    body: JSON.stringify({ assetName: file.name, assetType, category, location, size: Number(file.size || 0) })
  });
  const body = (await response.json().catch(() => ({}))) as JsonObject;
  if (!response.ok) {
    return jsonResponse(flattenError(body), response.status);
  }
  const asset = (body.asset ?? body.data ?? null) as Record<string, unknown> | null;
  const media = asset ? assetToAdminMediaItem(asset) : null;
  if (!media) {
    return jsonResponse({ error: `${file.name} was stored but could not be read back as ${assetType === 'Audio' ? 'a sound file' : 'a video'}.` }, 500);
  }
  return jsonResponse({ media }, 201);
}

export async function builderAdminFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const [path, query = ''] = input.split('?');
  const method = String(init.method ?? 'GET').toUpperCase();

  if (path === '/api/admin/media') {
    if (method === 'GET') return listMedia();
    if (method === 'POST') return uploadMedia(init);
    return jsonResponse({ error: `Unsupported media operation ${method}.` }, 405);
  }

  for (const [pattern, replacement, resource] of PATH_REWRITES) {
    if (!pattern.test(path)) continue;

    const target = path.replace(pattern, replacement) + (query ? `?${query}` : '');
    const headers: Record<string, string> = {
      ...starcasterScopedHeaders(),
      ...((init.headers as Record<string, string>) ?? {})
    };
    if (typeof init.body === 'string' && !headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(target, { ...init, headers, credentials: 'include' });
    const body = (await response.json().catch(() => ({}))) as JsonObject;
    const transformed = response.ok ? applyResponseKeys(body, resource) : flattenError(body);
    return jsonResponse(transformed, response.status);
  }

  // Unmapped paths (e.g. /api/contact in preview) fall through to plain fetch.
  return fetch(input, init);
}
