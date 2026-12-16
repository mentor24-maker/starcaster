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

function isPrivateIPv6(text) {
  const raw = String(text).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (raw === '::' || raw === '::1') return true;
  // IPv4 carried inside an IPv6 address (::ffff:10.0.0.1 or ::ffff:0a00:0001)
  const dotted = raw.match(/^(?:::ffff:|::)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return isPrivateIPv4(dotted[1]);
  const hex = raw.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return isPrivateIPv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const first = parseInt(raw.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return true;   // unique local fc00::/7
  if ((first & 0xffc0) === 0xfe80) return true;   // link-local fe80::/10
  if ((first & 0xff00) === 0xff00) return true;   // multicast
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
  if (host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s)) || !host.includes('.')) {
    return refuse();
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
 * Make a Playwright browser context refuse any request (the page, a redirect,
 * a picture or script it pulls in) that lands on a non-public address. The
 * first check on the typed address cannot see where a redirect leads.
 */
async function guardBrowserContext(context, { lookup } = {}) {
  await context.route('**/*', async (route) => {
    const target = route.request().url();
    if (/^(data|blob|about):/i.test(target)) return route.continue();
    const verdict = await checkPublicUrl(target, { lookup });
    return verdict.ok ? route.continue() : route.abort('blockedbyclient');
  });
}

module.exports = { checkPublicUrl, isPrivateAddress, guardBrowserContext };
