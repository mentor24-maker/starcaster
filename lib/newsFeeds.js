'use strict';

/**
 * News Headlines module (`news-headlines`, SC-1113) — the server half: read the
 * news feeds a site owner chose, merge them newest first, hand back plain text.
 *
 * WHY THIS RUNS ON OUR SERVER
 * A browser cannot read another site's feed (the news site does not allow it),
 * and a page that asked every feed on every visit would hammer the news sites.
 * So the server reads each feed, keeps what it read for 15 minutes, and gives
 * the page one small answer.
 *
 * WHAT KEEPS IT SAFE
 *  - Every address goes through `fetchPublic` (lib/safeFetchUrl.js): public
 *    hosts only, every redirect hop checked, a short timeout. Feed addresses
 *    come out of a module's saved settings, never out of a visitor's request.
 *  - The body is read with a size limit, so a huge or endless response cannot
 *    fill memory.
 *  - Everything that reaches the page is plain text: markup is removed from
 *    titles and excerpts, and only http/https links are kept.
 *
 * A feed that fails is reported by name with a plain reason (the Builder shows
 * it) and never throws: the other feeds still show.
 */

const { fetchPublic } = require('./safeFetchUrl');
const { replaceTags, replaceBlocks, unwrapCdata, lazySpans } = require('./linearHtmlStrip');

/** Same limits as lib/builder-client/news-headlines.ts. Keep them in step. */
const MAX_FEEDS = 10;
const MAX_COUNT = 24;
const DEFAULT_COUNT = 6;

const CACHE_MS = 15 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
const FETCH_TIMEOUT_MS = 8000;
const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_ITEMS_PER_FEED = 50;
const EXCERPT_CHARS = 220;

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
  ndash: '–', mdash: '—', hellip: '…',
};

function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return ' ';
      try { return String.fromCodePoint(code); } catch (_) { return ' '; }
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

/**
 * Anything a feed gave us as text, made plain. Feeds often carry HTML twice
 * over (escaped inside CDATA), so decode and strip until it stops changing,
 * then drop any angle bracket left over. The page also renders this as text,
 * not markup — this is the second lock, not the only one.
 */
function toPlainText(raw) {
  let text = String(raw ?? '');
  text = unwrapCdata(text);
  for (let pass = 0; pass < 3; pass += 1) {
    const before = text;
    text = replaceTags(replaceBlocks(decodeEntities(text), ['script', 'style'], { opening: '\\b', closing: '\\s*>' }), ' ');
    if (text === before) break;
  }
  return text.replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
}

function shorten(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:–—-]+$/, '')}…`;
}

/** An http(s) address, or ''. Never javascript:, data:, or a relative guess. */
function safeLink(raw) {
  const text = toPlainText(raw);
  if (!text) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch (_) {
    return '';
  }
}

function firstTag(block, names) {
  for (const name of names) {
    // /<name(?:\s[^>]*)?>([\s\S]*?)<\/name\s*>/i, without rescanning (lib/linearHtmlStrip.js)
    const spans = lazySpans(block, {
      candidate: `<${name}(?=[\\s>])`,
      opener: `<${name}(?:\\s[^>]*)?>`,
      closer: () => `<\\/${name}\\s*>`,
      exactEnd: true,
    });
    const first = spans.next();
    if (!first.done) return block.slice(first.value.bodyStart, first.value.bodyEnd);
  }
  return '';
}

/** Every `<link ...>` tag's attribute text, as `/<link\b([^>]*?)\/?>/gi` finds them, in one pass. */
function linkTagAttributes(block) {
  const starts = /<link\b/gi;
  const links = [];
  let at = 0;
  while (at <= block.length) {
    starts.lastIndex = at;
    const m = starts.exec(block);
    if (!m) break;
    const gt = block.indexOf('>', m.index + 5);
    if (gt < 0) break;
    const end = block[gt - 1] === '/' && gt - 1 >= m.index + 5 ? gt - 1 : gt;
    links.push(block.slice(m.index + 5, end));
    at = gt + 1;
  }
  return links;
}

function atomLink(block) {
  const links = linkTagAttributes(block);
  const attr = (attrs, name) => {
    const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
    return m ? (m[2] ?? m[3] ?? '') : '';
  };
  const alternate = links.find((a) => !attr(a, 'rel') || attr(a, 'rel').toLowerCase() === 'alternate') ?? links[0];
  return alternate ? attr(alternate, 'href') : '';
}

function toIso(raw) {
  const text = toPlainText(raw);
  if (!text) return '';
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

/** Does this look like a news feed at all? */
function looksLikeFeed(xml) {
  return /<(rss|feed|rdf:RDF)\b/i.test(String(xml).slice(0, 4000));
}

/**
 * RSS 2.0, RSS 1.0 and Atom to items: { title, link, publishedAt, excerpt }.
 * An entry with no title or no usable link is dropped — a headline that goes
 * nowhere is not a headline.
 */
function parseFeed(xml) {
  const text = String(xml || '');
  // /<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi (and the same for entry), without rescanning
  const blocksOf = (name, atom) => [...lazySpans(text, {
    candidate: `<${name}\\b`,
    opener: `<${name}\\b[^>]*>`,
    closer: () => `<\\/${name}\\s*>`,
    exactEnd: true,
  })].map((span) => ({ body: text.slice(span.bodyStart, span.bodyEnd), atom }));
  const blocks = [...blocksOf('item', false), ...blocksOf('entry', true)];
  const items = [];
  for (const { body, atom } of blocks) {
    const title = toPlainText(firstTag(body, ['title']));
    const link = safeLink(atom ? atomLink(body) : (firstTag(body, ['link']) || atomLink(body)));
    if (!title || !link) continue;
    const when = firstTag(body, ['pubDate', 'published', 'updated', 'dc:date']);
    const summary = firstTag(body, ['description', 'summary', 'content:encoded', 'content']);
    items.push({
      title: shorten(title, 300),
      link,
      publishedAt: toIso(when),
      excerpt: shorten(toPlainText(summary), EXCERPT_CHARS),
    });
    if (items.length >= MAX_ITEMS_PER_FEED) break;
  }
  return items;
}

/**
 * The feed list as saved: a JSON array (or the string of one) of
 * { url, source, topic }. Bad rows are dropped, not fixed. Blank source falls
 * back to the host name so a headline always says where it came from.
 */
function normalizeFeeds(raw) {
  let list = raw;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch (_) { list = []; }
  }
  if (!Array.isArray(list)) return [];
  const feeds = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const urlText = String(entry.url ?? '').trim();
    let url;
    try {
      const parsed = new URL(urlText);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      url = parsed.href;
    } catch (_) { continue; }
    const host = new URL(url).hostname.replace(/^www\./, '');
    feeds.push({
      url,
      source: toPlainText(entry.source).slice(0, 60) || host,
      topic: toPlainText(entry.topic).slice(0, 40),
    });
    if (feeds.length >= MAX_FEEDS) break;
  }
  return feeds;
}

function clampCount(raw) {
  const n = parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return DEFAULT_COUNT;
  return Math.min(MAX_COUNT, Math.max(1, n));
}

// ── The 15-minute keep ─────────────────────────────────────────────────────
// One entry per feed ADDRESS, holding what was read (not the owner's source
// name or topic, which are applied after). Only a good read is kept: a failure
// is retried on the next visit rather than remembered for a quarter of an hour.
const cache = new Map();

function cacheGet(url, now) {
  const hit = cache.get(url);
  if (!hit) return null;
  if (now - hit.at >= CACHE_MS) { cache.delete(url); return null; }
  return hit.items;
}

function cachePut(url, items, now) {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    // Oldest first; Map keeps insertion order.
    cache.delete(cache.keys().next().value);
  }
  cache.set(url, { at: now, items });
}

function clearCache() { cache.clear(); }

/** Read the body as text, giving up past the size limit. */
async function readLimitedText(res, limit) {
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        try { await reader.cancel(); } catch (_) { /* already closed */ }
        throw new Error('the feed is too large to read');
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const text = await res.text();
  if (text.length > limit) throw new Error('the feed is too large to read');
  return text;
}

/** A plain reason for a failure the reader hit, never a stack trace. */
function reasonFor(err) {
  const message = String((err && err.message) || err || '');
  if (err && (err.name === 'TimeoutError' || err.name === 'AbortError' || /aborted|timed out/i.test(message))) {
    return 'the feed did not answer in time';
  }
  if (/too large/.test(message)) return message;
  // fetchPublic's own refusals ("That address is not public…") already read as sentences.
  if (/^That address|redirects/.test(message)) return message.replace(/\.$/, '').replace(/^That/, 'that');
  return 'the address could not be reached';
}

/**
 * One feed's items. { ok: true, items } or { ok: false, reason }.
 * `deps.fetchImpl` / `deps.lookup` / `deps.now` exist for the tests only.
 */
async function readFeed(url, deps = {}) {
  const now = deps.now ? deps.now() : Date.now();
  const kept = cacheGet(url, now);
  if (kept) return { ok: true, items: kept };
  try {
    const res = await fetchPublic(url, {
      fetchImpl: deps.fetchImpl,
      lookup: deps.lookup,
      timeoutMs: deps.timeoutMs || FETCH_TIMEOUT_MS,
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; StarCasterNewsReader/1.0)',
        accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5',
      },
    });
    if (!res.ok) return { ok: false, reason: `the address answered with an error (${res.status})` };
    const xml = await readLimitedText(res, MAX_FEED_BYTES);
    if (!looksLikeFeed(xml)) return { ok: false, reason: 'the address did not return a news feed' };
    const items = parseFeed(xml);
    if (!items.length) return { ok: false, reason: 'the feed has no headlines in it' };
    cachePut(url, items, now);
    return { ok: true, items };
  } catch (err) {
    return { ok: false, reason: reasonFor(err) };
  }
}

/**
 * The headlines a module shows: every feed read, merged, newest first, capped.
 * Returns { items, problems } where a problem is { source, url, reason } for a
 * feed that could not be read. Items without a date sort last.
 */
async function loadHeadlines(rawFeeds, rawCount, deps = {}) {
  const feeds = normalizeFeeds(rawFeeds);
  const count = clampCount(rawCount);
  const results = await Promise.all(feeds.map((feed) => readFeed(feed.url, deps)));
  const nowMs = typeof deps.now === 'function' ? Number(deps.now()) : Date.now();
  const items = [];
  const problems = [];
  results.forEach((result, index) => {
    const feed = feeds[index];
    if (!result.ok) {
      problems.push({ source: feed.source, url: feed.url, reason: result.reason });
      return;
    }
    for (const item of result.items) {
      // A story dated in the future (a feed with a wrong clock or a scheduled
      // post) would sort first and read "just now"; show it as of now.
      const publishedAt = item.publishedAt && Date.parse(item.publishedAt) > nowMs
        ? new Date(nowMs).toISOString()
        : item.publishedAt;
      items.push({ ...item, publishedAt, source: feed.source, topic: feed.topic });
    }
  });
  items.sort((a, b) => {
    if (!a.publishedAt && !b.publishedAt) return 0;
    if (!a.publishedAt) return 1;
    if (!b.publishedAt) return -1;
    return b.publishedAt.localeCompare(a.publishedAt);
  });
  // The same story twice (a feed that repeats an item, or two overlapping
  // feeds such as BBC Top Stories + World): keep the newest, drop the rest,
  // BEFORE the cap so a duplicate never takes a slot.
  const seen = new Set();
  const unique = items.filter((item) => {
    const key = String(item.link || '').trim();
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { items: unique.slice(0, count), problems, feedCount: feeds.length };
}

module.exports = {
  MAX_FEEDS,
  MAX_COUNT,
  DEFAULT_COUNT,
  CACHE_MS,
  toPlainText,
  safeLink,
  parseFeed,
  firstTag,
  atomLink,
  normalizeFeeds,
  clampCount,
  readFeed,
  loadHeadlines,
  clearCache,
};
