'use strict';

/**
 * The page an emailed "Unsubscribe" link opens (SC-1143).
 *
 *   GET  /api/public/crm-unsubscribe?t=<token>   a page with one button
 *   POST /api/public/crm-unsubscribe             the button: form field `t`
 *
 * SECURITY. Public like the rest of /api/public/ (no login, no new exemption).
 * What it acts on is decided by the signed token (lib/crmContactEmail.js): it
 * names the project and the address, and only this server could have made it.
 * GET changes nothing, because mail scanners open every link in an email and
 * would unsubscribe everyone; only the POST from the button does. Unsubscribing
 * twice is not an error. The page never echoes the address to a forged link.
 */

const { sendErr } = require('./http');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const email = require('../lib/crmContactEmail');

const PATH = '/api/public/crm-unsubscribe';

function esc(v) { return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(html);
}

function page(title, bodyHtml) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>`
    + `<body style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:64px auto;padding:0 20px;color:#18324a;"><h1 style="font-size:22px;">${esc(title)}</h1>${bodyHtml}</body></html>`;
}

const BAD_LINK = page('This link does not work', '<p>It may have been copied incompletely. Please use the link in your email.</p>');

function readForm(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 4096) { raw = ''; req.destroy(); } });
    req.on('end', () => resolve(new URLSearchParams(raw)));
    req.on('error', () => resolve(new URLSearchParams('')));
  });
}

/** true when this module answered the request. */
async function handle(req, res, pathname, method) {
  if (pathname !== PATH) return false;
  if (checkEndpointLimit(req, res, 'crm.public.unsubscribe')) return true;
  if (method === 'GET') {
    const token = new URL(req.url, 'http://local').searchParams.get('t');
    if (!email.readUnsubscribeToken(token)) return sendHtml(res, 404, BAD_LINK), true;
    sendHtml(res, 200, page('Stop receiving these emails?',
      `<form method="POST" action="${PATH}"><input type="hidden" name="t" value="${esc(token)}">`
      + '<p>Press the button and you will not get any more emails from this sender.</p>'
      + '<button type="submit" style="padding:10px 20px;font-size:15px;">Unsubscribe</button></form>'));
    return true;
  }
  if (method === 'POST') {
    const token = (await readForm(req)).get('t');
    const who = email.readUnsubscribeToken(token);
    if (!who) return sendHtml(res, 404, BAD_LINK), true;
    const saved = await email.addUnsubscribe({ projectId: who.projectId, email: who.email, contactId: who.contactId, source: 'link' });
    if (!saved.ok) {
      console.error(`[crm] unsubscribe was not saved: ${saved.error}`);
      return sendHtml(res, 503, page('We could not save that', '<p>Your request was not saved. Please try again in a few minutes.</p>')), true;
    }
    return sendHtml(res, 200, page('You are unsubscribed', '<p>You will not get any more emails from this sender.</p>')), true;
  }
  return sendErr(res, 405, 'Use GET or POST', { code: 'METHOD_NOT_ALLOWED' }), true;
}

const manifest = {
  id:       'crm-unsubscribe',
  label:    'CRM unsubscribe link',
  prefixes: ['/api/public/crm-unsubscribe'],
};

module.exports = { handle, manifest };
