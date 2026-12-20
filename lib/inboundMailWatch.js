'use strict';

/**
 * Can inbound email reach StarCaster? (SC-1048)
 *
 * From 2026-11-30 to 2026-12-15 no email to an alphire.agency address was
 * forwarded, and nothing said so. SC-943 had fenced the API off every host but
 * `app.starcaster.pro`; Resend's `email.received` webhook was still pointed at
 * `www.starcaster.pro`, so every call was answered 403 before StarCaster could
 * log it, and Resend then switched the webhook off. It was found by accident,
 * while Dane waited on a verification email from Stripe.
 *
 * Two things have to be asked, because either alone passes while the other is
 * broken: WHERE does Resend actually call (its webhook list), and does that
 * address answer the way a healthy route does (an unsigned `{}` POST must come
 * back `401 BAD_SIGNATURE`). A probe of the right host proves nothing about a
 * webhook left on the wrong one.
 *
 * Verdicts, never two (docs/DOCTRINE.md §3.11):
 *   OK           an enabled email.received webhook on a system host, and it
 *                answers 401 BAD_SIGNATURE
 *   ALARM        disabled / no such webhook / wrong host / the probe answers
 *                anything else
 *   CANNOT TELL  Resend could not be read — never a pass
 *
 * Pure half only; `scripts/inbound_mail_watch.mjs` reads, probes, stamps and
 * posts. Nothing here ever sees or returns a key, a signing secret or a body.
 */

const { isSystemHost } = require('./publicSiteHosts.js');
const { plan } = require('./workerWatch.js');

const VERDICT = Object.freeze({ OK: 'OK', ALARM: 'ALARM', CANNOT_TELL: 'CANNOT TELL' });
const EXIT = Object.freeze({ OK: 0, ALARM: 1, 'CANNOT TELL': 2 });
const EVENT = 'email.received';

function hostOf(endpoint) {
  try { return new URL(String(endpoint)).host; } catch { return ''; }
}

/** The email.received webhooks in a Resend list answer, whatever shape it came in. */
function inboundWebhooks(list) {
  const rows = Array.isArray(list) ? list : Array.isArray(list?.data) ? list.data : [];
  return rows.filter((w) => Array.isArray(w?.events) && w.events.includes(EVENT));
}

/** Name a probe answer in a few safe words — a status and the route's error code, never a body. */
function describeProbe(probe) {
  if (!probe || probe.error) return `no answer (${String(probe?.error || 'no reading')})`;
  return probe.code ? `${probe.status} ${probe.code}` : String(probe.status);
}

const probeHealthy = (probe) => !!probe && !probe.error && probe.status === 401 && probe.code === 'BAD_SIGNATURE';

/**
 * What Resend says, plus what probing each address said.
 *   resend  — { error } when the list could not be read, else { list }
 *   probes  — { [endpoint]: { status, code } | { error } } for each enabled endpoint
 */
function judge({ resend, probes = {} }) {
  if (!resend || resend.error) {
    return {
      verdict: VERDICT.CANNOT_TELL,
      reason: `Resend's webhook list could not be read (${String(resend?.error || 'no reading')}), `
        + 'so there is no way to say where inbound mail is being sent.',
    };
  }
  const hooks = inboundWebhooks(resend.list);
  if (!hooks.length) {
    return { verdict: VERDICT.ALARM, kind: 'missing', reason: `Resend has no "${EVENT}" webhook at all, so no inbound mail reaches StarCaster.` };
  }
  const enabled = hooks.filter((w) => String(w.status || '').toLowerCase() === 'enabled');
  if (!enabled.length) {
    const where = hooks.map((w) => w.endpoint).filter(Boolean).join(', ') || 'an unknown address';
    return {
      verdict: VERDICT.ALARM, kind: 'disabled',
      reason: `the "${EVENT}" webhook (${where}) is ${String(hooks[0].status || 'not enabled')}. `
        + 'Resend sends nothing while it is off, and mail received meanwhile cannot be replayed from StarCaster.',
    };
  }
  const problems = [];
  for (const w of enabled) {
    const host = hostOf(w.endpoint);
    if (!host) { problems.push(`its address "${String(w.endpoint || '')}" is not a usable URL`); continue; }
    if (!isSystemHost(host)) {
      problems.push(`it calls ${w.endpoint}, and ${host} is not a system host (the SC-943 fence answers 403 there; Resend then disables the webhook)`);
    }
    const probe = probes[w.endpoint];
    if (!probeHealthy(probe)) problems.push(`an unsigned probe of ${w.endpoint} answered ${describeProbe(probe)}, not 401 BAD_SIGNATURE`);
  }
  if (problems.length) return { verdict: VERDICT.ALARM, kind: 'route', reason: problems.join('; and ') };
  return {
    verdict: VERDICT.OK,
    reason: `${enabled.map((w) => w.endpoint).join(', ')} is enabled and answers 401 BAD_SIGNATURE`,
  };
}

function renderAlarm({ judged, node, at }) {
  if (judged.verdict === VERDICT.CANNOT_TELL) {
    return [
      '[CC-starcaster] ⚠️ Inbound email — CANNOT TELL whether it can reach StarCaster',
      '',
      judged.reason,
      '',
      'This is not a pass. Until Resend can be read, a webhook that is off or on the wrong address goes unnoticed — '
        + 'exactly what happened from 2026-11-30 to 2026-12-15.',
      `Checked from ${node} at ${at}. Re-posts every 6h while it stays this way.`,
    ].join('\n');
  }
  return [
    '[CC-starcaster] 🔴 Inbound email is NOT reaching StarCaster',
    '',
    'Mail to the alphire.agency addresses (admin@, dane@) is not being forwarded.',
    '',
    `What is wrong: ${judged.reason}`,
    '',
    'The webhook must be enabled and point at https://app.starcaster.pro/api/webhooks/resend/inbound '
      + '(docs/INBOUND_EMAIL.md, section 3). Changing it in Resend is Dane\'s browser login.',
    `Checked from ${node} at ${at}. Re-posts every 6h while it stays this way; one all-clear when it is healthy.`,
  ].join('\n');
}

function renderClear({ judged, node, at }) {
  return [
    '[CC-starcaster] ✅ Inbound email can reach StarCaster again',
    '',
    `${judged.reason}.`,
    `Checked from ${node} at ${at}.`,
  ].join('\n');
}

module.exports = { VERDICT, EXIT, EVENT, inboundWebhooks, describeProbe, judge, plan, renderAlarm, renderClear };
