#!/usr/bin/env node
/**
 * `npm run inbound-mail-watch` — can inbound email reach StarCaster? (SC-1048)
 *
 * Reads Resend's webhook list, then posts the unsigned `{}` probe to the
 * address each enabled `email.received` webhook actually calls. The why and the
 * verdicts are in lib/inboundMailWatch.js; this file reads, probes, stamps and
 * posts. It never prints the Resend key, a signing secret or a response body.
 *
 *   npm run inbound-mail-watch                       read and print, write nothing
 *   npm run inbound-mail-watch -- --check            the same, and post to the bus on ALARM / CANNOT TELL
 *   npm run inbound-mail-watch -- --check --dry-run  say what it WOULD post, send nothing, stamp nothing
 *   npm run inbound-mail-watch -- --scheduled        what the relay runs: at most one real reading an hour
 *   npm run inbound-mail-watch -- --url <address>    judge this address as if it were the enabled webhook
 *                                                    (rehearsal; Resend is not read; always dry: never posts or stamps)
 *
 * Exit: 0 OK, 1 ALARM, 2 CANNOT TELL. run_bus_relay.sh guards the call with
 * `|| true` — a finding about the webhook is not this script's failure.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const watch = require('../lib/inboundMailWatch.js');
const heartbeat = require('../lib/nodeHeartbeat.js');
const clickup = require('./lib/clickup.cjs');

const TIMEOUT_MS = 15000;
const READ_EVERY_MS = 60 * 60 * 1000;

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const arg = (name, fallback = '') => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
// A rehearsal (--url) judges a made-up webhook list, so it must never post or
// stamp: that would raise a fake alarm, or clear a real one, on the shared stamps.
const REHEARSAL = Boolean(arg('url'));
const DRY = flag('dry-run') || REHEARSAL;
const SCHEDULED = flag('scheduled');
const CHECK = flag('check') || SCHEDULED;

const dir = heartbeat.heartbeatDir();
const STAMPS = {
  [watch.VERDICT.ALARM]: path.join(dir, 'inbound-mail-watch-alarm.stamp'),
  [watch.VERDICT.CANNOT_TELL]: path.join(dir, 'inbound-mail-watch-cannot-tell.stamp'),
};
const READ_STAMP = path.join(dir, 'inbound-mail-watch-read.stamp');
const readStamp = (file) => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; } };

const fail = (err) => {
  const cause = err?.cause?.code || err?.cause?.message || '';
  const msg = err?.name === 'TimeoutError' ? `no answer within ${TIMEOUT_MS / 1000}s` : String(err?.message || err);
  return { error: (cause ? `${msg}: ${cause}` : msg).slice(0, 200) };
};

if (SCHEDULED && !DRY) {
  const last = Date.parse(readStamp(READ_STAMP));
  if (Number.isFinite(last) && Date.now() - last < READ_EVERY_MS) {
    console.log(`inbound-mail-watch: read ${Math.round((Date.now() - last) / 60000)}m ago — one real reading an hour, nothing to do.`);
    process.exit(0);
  }
}

async function listWebhooks() {
  const key = String(process.env.RESEND_API_KEY || '').trim();
  if (!key) return { error: 'RESEND_API_KEY is not set where this check runs (the dev config)' };
  try {
    const res = await fetch('https://api.resend.com/webhooks', {
      headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      // A sending-only key is refused here (401/403): that is "could not read", never a pass.
      return { error: `Resend answered ${res.status} to the webhook list${res.status === 401 || res.status === 403 ? ' — the key may lack access to list webhooks' : ''}` };
    }
    return { list: await res.json() };
  } catch (err) {
    return fail(err);
  }
}

// Status and the route's own error code only — never the body.
async function probe(url) {
  try {
    const res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    let code = '';
    try {
      const j = await res.json();
      code = String(j?.code || j?.error?.code || '').replace(/[^A-Z0-9_]/g, '').slice(0, 40);
    } catch { /* not JSON: the status alone is the answer */ }
    return { status: res.status, code };
  } catch (err) {
    return fail(err);
  }
}

const override = arg('url');
const resend = override
  ? { list: { data: [{ endpoint: override, events: [watch.EVENT], status: 'enabled' }] } }
  : await listWebhooks();

const probes = {};
if (resend.list) {
  for (const w of watch.inboundWebhooks(resend.list)) {
    if (String(w.status || '').toLowerCase() === 'enabled' && w.endpoint) probes[w.endpoint] = await probe(w.endpoint);
  }
}

const judged = watch.judge({ resend, probes });
for (const [endpoint, p] of Object.entries(probes)) console.log(`inbound-mail-watch: ${endpoint} -> probe: ${watch.describeProbe(p)}`);
console.log(`inbound-mail-watch: ${judged.verdict} — ${judged.reason}`);

if (SCHEDULED && !DRY) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(READ_STAMP, `${new Date().toISOString()}\n`);
}

if (CHECK) {
  const node = (require('../lib/nodeRoles.js').thisNode().name) || 'an unnamed machine';
  const at = new Date().toISOString();
  const anyOpen = Object.values(STAMPS).some((file) => readStamp(file));
  const decided = watch.plan({ verdict: judged.verdict, alarmAt: readStamp(STAMPS[judged.verdict] || ''), anyOpen });
  console.log(`inbound-mail-watch: ${decided.action} — ${decided.why}`);

  if (decided.action !== 'none') {
    const text = decided.action === 'post'
      ? watch.renderAlarm({ judged, node, at })
      : watch.renderClear({ judged, node, at });
    if (DRY) {
      console.log(`--- would post to the bus (the tracker's) ---\n${text}\n--- (dry run: nothing sent, nothing stamped) ---`);
    } else {
      try {
        clickup.postBusMessage(text);
        fs.mkdirSync(dir, { recursive: true });
        if (decided.action === 'post') {
          fs.writeFileSync(STAMPS[judged.verdict], `${at}\n`);
          for (const [verdict, file] of Object.entries(STAMPS)) if (verdict !== judged.verdict) fs.rmSync(file, { force: true });
        } else {
          for (const file of Object.values(STAMPS)) fs.rmSync(file, { force: true });
        }
        console.log('inbound-mail-watch: posted to the bus.');
      } catch (err) {
        console.error(`inbound-mail-watch: could NOT post to the bus (${String(err?.message || err).slice(0, 300)}); not stamping it as sent.`);
      }
    }
  }
}

process.exit(watch.EXIT[judged.verdict]);
