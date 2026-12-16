'use strict';

/**
 * Is this web address safe for OUR server to open on someone's behalf?
 *
 * Some routes make the server (or a hidden browser on it) open an address a
 * caller typed: the screenshot and PDF-thumbnail tools, and Site Import. Left
 * alone, "open this address" reaches services that are not on the public
 * internet at all (localhost, the office network, the cloud host's own
 * metadata address) and hands the picture back. So: public hosts only.
 *
 * The name is resolved first and EVERY address it answers with must be
 * public, so a name that points at a private address is refused as well as a
 * bare private address. The check is async because of that lookup.
 *
 * Verdicts are never silent: a refusal carries a plain reason, and a name that
 * cannot be resolved is refused with its own reason rather than let through.
 */

const dns = require('dns').promises;
const net = require('net');

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp'];

function parseIPv4(text) {
  const parts = String(text).split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !(n >= 0 && n <= 255))) return null;
  return nums;
}

function isPrivateIPv4(text) {
  const n = parseIPv4(text);
  if (!n) return true; // cannot read it → do not trust it
  const [a, b] = n;
  if (a === 0) return true;                       // "this network"
  if (a === 10) return true;                      // private
  if (a === 127) return true;                     // loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 169 && b === 254) return true;        // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;  // private
  if (a === 192 && b === 0 && n[2] === 0) return true; // protocol assignments
  if (a === 192 && b === 168) return true;        // private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true;                      // multicast, reserved, broadcast
  return false;
}

/** Expand an IPv6 literal to eight 16-bit groups, or null if unreadable. */
function expandIPv6(text) {
  let raw = String(text).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  // A dotted IPv4 tail (::ffff:10.0.0.1) becomes two hex groups first.
  const tail = raw.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const v4 = parseIPv4(tail[2]);
    if (!v4) return null;
    raw = `${tail[1]}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = raw.split('::');
  if (halves.length > 2) return null;
  const toGroups = (part) => (part === '' ? [] : part.split(':'));
  const head = toGroups(halves[0]);
  const rest = halves.length === 2 ? toGroups(halves[1]) : [];
  let groups;
  if (halves.length === 2) {
    const missing = 8 - head.length - rest.length;
    if (missing < 1) return null;
    groups = head.concat(Array(missing).fill('0'), rest);
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return nums.some((n) => Number.isNaN(n)) ? null : nums;
}

function v4FromGroups(hi, lo) {
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

function isPrivateIPv6(text) {
  const g = expandIPv6(text);
  if (!g) return true; // cannot read it → do not trust it
  const zero = (from, to) => g.slice(from, to).every((n) => n === 0);
  if (zero(0, 8)) return true;                                   // ::
  if (zero(0, 7) && g[7] === 1) return true;                     // ::1
  // IPv4 carried inside an IPv6 address: decode it and judge the IPv4.
  if (zero(0, 6)) return isPrivateIPv4(v4FromGroups(g[6], g[7])); // ::a.b.c.d (old compatible form)
  if (zero(0, 5) && g[5] === 0xffff) return isPrivateIPv4(v4FromGroups(g[6], g[7])); // ::ffff:a.b.c.d
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return isPrivateIPv4(v4FromGroups(g[6], g[7])); // ::ffff:0:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) {
    if (zero(2, 6)) return isPrivateIPv4(v4FromGroups(g[6], g[7])); // 64:ff9b::/96 NAT64
    return true;                                                  // 64:ff9b:1::/48 local-use
  }
  if (g[0] === 0x2002) return isPrivateIPv4(v4FromGroups(g[1], g[2])); // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return true;                // Teredo tunnels
  if (g[0] === 0x2001 && g[1] === 0xdb8) return true;            // documentation
  if ((g[0] & 0xfe00) === 0xfc00) return true;                   // unique local fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true;                   // link-local fe80::/10
  if ((g[0] & 0xffc0) === 0xfec0) return true;                   // site-local fec0::/10
  if ((g[0] & 0xff00) === 0xff00) return true;                   // multicast
  return false;
}

/** Is this one literal address (v4 or v6) a non-public one? */
function isPrivateAddress(address) {
  const kind = net.isIP(String(address).replace(/^\[|\]$/g, ''));
  if (kind === 4) return isPrivateIPv4(address);
  if (kind === 6) return isPrivateIPv6(address);
  return true;
}

/**
 * Check an address. Returns { ok: true, url } (url = normalised href) or
 * { ok: false, error } with a sentence fit to show the operator.
 * `lookup` is injectable so tests need no network.
 */
async function checkPublicUrl(raw, { lookup } = {}) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch (_) {
    return { ok: false, error: 'A valid web address is required' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: 'The address must use http or https' };
  }
  if (url.username || url.password) {
    return { ok: false, error: 'The address must not contain a username or password' };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return { ok: false, error: 'A valid web address is required' };
  const bare = host.replace(/^\[|\]$/g, '');
  const refuse = () => ({
    ok: false,
    error: 'That address points at a private or internal network, so it cannot be opened from here. Use a public website address.',
  });

  if (net.isIP(bare)) {
    return isPrivateAddress(bare) ? refuse() : { ok: true, url: url.href };
  }
  if (host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    return refuse();
  }
  if (!host.includes('.')) {
    return { ok: false, error: `"${host}" is not a full website address. Include the full domain, for example example.com.` };
  }

  let answers;
  try {
    answers = await (lookup || ((h) => dns.lookup(h, { all: true })))(host);
  } catch (err) {
    return { ok: false, error: `Could not find a website at ${host}` };
  }
  const list = Array.isArray(answers) ? answers : [answers];
  if (!list.length) return { ok: false, error: `Could not find a website at ${host}` };
  if (list.some((a) => isPrivateAddress(a && a.address ? a.address : a))) return refuse();
  return { ok: true, url: url.href };
}

/**
 * Make a Playwright browser context refuse any request (the page, a picture
 * or script it pulls in, or any hop of a redirect) that lands on a non-public
 * address.
 *
 * A route handler only sees the FIRST address of a redirect chain: a public
 * host answering "302 → http://127.0.0.1/" would be followed by the browser
 * unchecked. So the handler makes each request itself with redirects switched
 * off, checks the address of every redirect hop before requesting it, and
 * hands the browser only the final answer. WebSockets (which route handlers
 * never see) are closed outright. A page that was redirected keeps the address
 * it was asked for in its location bar; its content is the final page's.
 *
 * The answer for each host is looked up once per guard, not once per picture.
 */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 10;

async function guardBrowserContext(context, { lookup } = {}) {
  const verdicts = new Map();
  const judge = (target) => {
    let key;
    try {
      const u = new URL(target);
      key = `${u.protocol}//${u.username}:${u.password}@${u.hostname}`;
    } catch (_) {
      key = target;
    }
    if (!verdicts.has(key)) verdicts.set(key, checkPublicUrl(target, { lookup }));
    return verdicts.get(key);
  };

  await context.route('**/*', async (route) => {
    try {
      const target = route.request().url();
      if (/^(data|blob|about):/i.test(target)) return await route.continue();
      const verdict = await judge(target);
      if (!verdict.ok) return await route.abort('blockedbyclient');
      let current = target;
      let response = await route.fetch({ maxRedirects: 0 });
      // Follow any redirect ourselves, checking every hop BEFORE it is
      // requested. (A redirect handed back to the browser is followed there
      // without coming through this handler again.)
      for (let hop = 0; REDIRECT_STATUSES.has(response.status()); hop += 1) {
        const location = response.headers().location;
        if (!location) break;
        if (hop >= MAX_REDIRECT_HOPS) return await route.abort('failed');
        const next = new URL(location, current).href;
        const hopVerdict = /^(data|blob|about):/i.test(next) ? { ok: false } : await judge(next);
        if (!hopVerdict.ok) return await route.abort('blockedbyclient');
        const switchToGet = response.status() !== 307 && response.status() !== 308
          && !['GET', 'HEAD'].includes(route.request().method());
        response = await route.fetch({ url: next, maxRedirects: 0, ...(switchToGet ? { method: 'GET' } : {}) });
        current = next;
      }
      return await route.fulfill({ response });
    } catch (_) {
      // A closed context or a failed request: end this request, never throw.
      try { await route.abort('failed'); } catch (__) { /* already handled */ }
    }
  });

  if (typeof context.routeWebSocket === 'function') {
    await context.routeWebSocket(/.*/, (ws) => { ws.close().catch(() => {}); });
  }
}

module.exports = { checkPublicUrl, isPrivateAddress, guardBrowserContext };
