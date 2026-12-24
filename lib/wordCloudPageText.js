'use strict';

/**
 * Word cloud Discovery, web pages (SC-1149): the readable words of a page whose
 * address a builder typed. Ported from WaveCenter's app/lib/webPageText.ts
 * (WC-363).
 *
 * The server opens the address, so an address must never steer it to a private
 * machine. That is lib/safeFetchUrl.js's job (`fetchPublic`): every address a
 * name answers with must be public, and every redirect hop is checked again
 * before it is followed. This file adds what a keyword reader needs on top:
 * one page per address and no links followed, a time limit and a size limit,
 * only web pages and plain text read, and the page's markup taken off.
 *
 * Every failure is that ONE address's problem, in words, and never "no
 * keywords": a page that could not be read must not look like a page with
 * nothing in it.
 */

const { fetchPublic } = require('./safeFetchUrl');

const SOURCES_MAX = 10;
const ADDRESS_MAX = 2000;
const PAGE_BYTES_MAX = 3 * 1024 * 1024;
/** What is sent back to the screen per page: ten of these stay well inside a host's response limit. */
const PAGE_TEXT_MAX = 200_000;
const TIME_LIMIT_MS = 10_000;
const USER_AGENT = 'StarCaster keyword reader';

class Refused extends Error {}

/** The named characters pages use most. Names keep their capitals: "Eacute" is not "eacute". */
const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…',
  szlig: 'ß', aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ', oslash: 'ø', Oslash: 'Ø', eth: 'ð', ETH: 'Ð', thorn: 'þ', THORN: 'Þ',
  lstrok: 'ł', Lstrok: 'Ł', dstrok: 'đ', Dstrok: 'Đ',
  // Invisible marks inside a word: dropped, so the word stays whole.
  shy: '', zwj: '', zwnj: '',
};
/** "eacute", "Ccaron" and the like are a letter and an accent. */
const ACCENTS = {
  grave: '̀', acute: '́', circ: '̂', tilde: '̃', macr: '̄', breve: '̆', dot: '̇', uml: '̈',
  ring: '̊', dblac: '̋', caron: '̌', cedil: '̧', ogon: '̨',
};

function named(name) {
  const known = [name, name.toLowerCase()].find((n) => Object.hasOwn(ENTITIES, n));
  if (known !== undefined) return ENTITIES[known];
  const accent = name.slice(1);
  return /^[a-z]/i.test(name) && Object.hasOwn(ACCENTS, accent) ? (name[0] + ACCENTS[accent]).normalize('NFC') : ' ';
}

/** Tags whose contents are not the page's words. */
const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'iframe', 'select']);
/** Tags that sit inside a sentence; any other ends it. */
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'mark', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr']);

/** A page's words without its markup. One pass, so no page can make it slow. */
function htmlText(html) {
  let out = '';
  // The last few characters written. Reading them off `out` itself would make the engine flatten the whole string every time.
  let tail = '';
  const add = (piece) => {
    out += piece;
    tail = piece.length >= 4 ? piece.slice(-4) : (tail + piece).slice(-4);
  };
  let at = 0;
  const tag = /<(!--|\/?[a-zA-Z][^\s/>]*|!)/g;
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    add(html.slice(at, m.index));
    let end;
    if (m[1] === '!--') {
      const close = html.indexOf('-->', m.index + 4);
      end = close < 0 ? html.length : close + 3;
    } else {
      // The tag's own ">", not one inside a quoted value.
      let quote = '';
      for (end = tag.lastIndex; end < html.length; end++) {
        const c = html[end];
        if (quote) quote = c === quote ? '' : quote;
        else if (c === '>') break;
        else if ((c === '"' || c === "'") && html[end - 1] === '=') quote = c;
      }
      end = Math.min(end + 1, html.length);
      const name = m[1].replace('/', '').toLowerCase();
      if (!m[1].startsWith('/') && SKIPPED.has(name) && html[end - 2] !== '/') {
        const close = new RegExp(`</${name}[\\s/>]`, 'gi');
        close.lastIndex = end;
        const found = close.exec(html);
        const after = found ? html.indexOf('>', found.index) : -1;
        end = after < 0 ? html.length : after + 1;
      }
      // An inline tag adds nothing, so "<span>W</span>elcome" stays one word; a footnote's number is kept apart.
      add(!INLINE.has(name) ? '\n\n' : name === 'sup' && /^(?:<[^>]{0,200}>)?\[?\d{1,3}\b/.test(html.slice(end, end + 210)) && /\p{L}{2}$/u.test(tail) ? ' ' : '');
    }
    at = end;
    tag.lastIndex = end;
  }
  add(html.slice(at));
  return out.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, what) => {
    if (what[0] !== '#') return named(what);
    const code = what[1] === 'x' || what[1] === 'X' ? parseInt(what.slice(2), 16) : Number(what.slice(1));
    // The same invisible marks written as numbers.
    if (code === 0xad || code === 0x200c || code === 0x200d) return '';
    return code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  });
}

function decoded(bytes, contentType) {
  const label = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]{0,200}?charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 2048).toString('latin1'))?.[1];
  try {
    return new TextDecoder(label ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** Runs of blank space made one, so they do not count toward the limit. */
const collapsed = (text) => text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** The body of a response, never more than PAGE_BYTES_MAX of it. */
async function bodyOf(response) {
  if (!response.body) return Buffer.alloc(0);
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > PAGE_BYTES_MAX) throw new Refused('is too big to read (over 3 MB)');
    parts.push(Buffer.from(part));
  }
  return Buffer.concat(parts);
}

/**
 * The words of one page, or why it was not read. Never throws.
 * `deps` lets a test replace the network: { fetchImpl, lookup, timeLimitMs }.
 * Returns { address, text, partial? } or { address, problem }.
 */
async function readWebPage(address, deps = {}) {
  if (typeof address !== 'string') return { address: '', problem: 'is not a web address' };
  if (address.length > ADDRESS_MAX) {
    return { address: `${address.slice(0, 57)}…`, problem: `is too long (over ${ADDRESS_MAX} characters), so it was not read` };
  }
  try {
    let response;
    try {
      response = await fetchPublic(address, {
        fetchImpl: deps.fetchImpl,
        lookup: deps.lookup,
        timeoutMs: deps.timeLimitMs ?? TIME_LIMIT_MS,
        headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,text/plain' },
      });
    } catch (err) {
      // fetchPublic's own verdicts are sentences fit to show; anything else is the network.
      const message = err instanceof Error ? err.message : '';
      if (/private or internal network/.test(message)) throw new Refused('points to a private or local machine, so it was not read');
      if (/Could not find a website|valid web address|http or https|username or password|redirects|not a full website/.test(message)) {
        throw new Refused(`could not be read: ${message.charAt(0).toLowerCase()}${message.slice(1)}`);
      }
      throw err;
    }
    try {
      const status = response.status;
      if (status < 200 || status >= 300) {
        throw new Refused(status === 401 || status === 403 ? `needs a sign-in or refused to be read (it answered ${status})` : `could not be read (it answered ${status})`);
      }
      const contentType = response.headers.get('content-type') || '';
      const kind = contentType.split(';')[0].trim().toLowerCase();
      if (!['text/html', 'application/xhtml+xml', 'text/plain'].includes(kind)) throw new Refused('is not a web page or plain text, so it was not read');
      const words = decoded(await bodyOf(response), contentType);
      const text = collapsed(kind === 'text/plain' ? words : htmlText(words));
      if (!text) throw new Refused('has no words to read');
      return text.length > PAGE_TEXT_MAX ? { address, text: text.slice(0, PAGE_TEXT_MAX), partial: true } : { address, text };
    } finally {
      try { await response.body?.cancel(); } catch (_) { /* already closed */ }
    }
  } catch (err) {
    if (err instanceof Refused) return { address, problem: err.message };
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) return { address, problem: 'took too long to answer' };
    console.error('word cloud discovery: could not read a web page:', err instanceof Error ? err.message : err);
    return { address, problem: 'could not be reached' };
  }
}

/** The addresses sent, or why none were read. */
function readAddresses(body) {
  const addresses = body && body.addresses;
  if (!Array.isArray(addresses) || addresses.length === 0 || addresses.length > SOURCES_MAX || addresses.some((a) => typeof a !== 'string')) {
    return { problem: `Give from 1 to ${SOURCES_MAX} web addresses. None was read.` };
  }
  return { addresses };
}

module.exports = { readWebPage, readAddresses, htmlText, SOURCES_MAX, ADDRESS_MAX, PAGE_BYTES_MAX, PAGE_TEXT_MAX };
