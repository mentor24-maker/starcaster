'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const watch = require('../../lib/inboundMailWatch.js');

/**
 * SC-1048 — from 2026-11-30 to 2026-12-15 inbound mail was refused (the webhook
 * sat on www.starcaster.pro, behind the SC-943 fence) and nothing said so.
 * Each alarm case below fails if its branch is removed from judge().
 */

const GOOD = 'https://app.starcaster.pro/api/webhooks/resend/inbound';
const WWW = 'https://www.starcaster.pro/api/webhooks/resend/inbound';
const HEALTHY = { status: 401, code: 'BAD_SIGNATURE' };
const hook = (endpoint, status = 'enabled', events = ['email.received']) => ({ endpoint, status, events });
const list = (...data) => ({ list: { data } });

test('judge: OK only when enabled, on a system host, and the probe is 401 BAD_SIGNATURE', () => {
  const j = watch.judge({ resend: list(hook(GOOD)), probes: { [GOOD]: HEALTHY } });
  assert.equal(j.verdict, 'OK');
  assert.equal(watch.EXIT[j.verdict], 0);
});

test('judge: ignores webhooks for other events', () => {
  const j = watch.judge({
    resend: list(hook('https://elsewhere.example/x', 'enabled', ['email.sent']), hook(GOOD)),
    probes: { [GOOD]: HEALTHY },
  });
  assert.equal(j.verdict, 'OK');
});

test('judge: a disabled webhook is an ALARM even when its address is right', () => {
  const j = watch.judge({ resend: list(hook(GOOD, 'disabled')), probes: {} });
  assert.equal(j.verdict, 'ALARM');
  assert.equal(j.kind, 'disabled');
  assert.match(j.reason, /disabled/);
  assert.equal(watch.EXIT[j.verdict], 1);
});

test('judge: a www.starcaster.pro endpoint is an ALARM naming the address', () => {
  const j = watch.judge({ resend: list(hook(WWW)), probes: { [WWW]: { status: 403, code: 'CLIENT_DOMAIN_API_FENCED' } } });
  assert.equal(j.verdict, 'ALARM');
  assert.match(j.reason, /www\.starcaster\.pro is not a system host/);
  assert.match(j.reason, /403 CLIENT_DOMAIN_API_FENCED/);
});

test('judge: a wrong host is an ALARM even if the probe happened to look healthy', () => {
  const j = watch.judge({ resend: list(hook(WWW)), probes: { [WWW]: HEALTHY } });
  assert.equal(j.verdict, 'ALARM');
  assert.match(j.reason, /not a system host/);
});

test('judge: no email.received webhook at all is an ALARM', () => {
  assert.equal(watch.judge({ resend: list(), probes: {} }).kind, 'missing');
  const j = watch.judge({ resend: list(hook(GOOD, 'enabled', ['email.sent'])), probes: {} });
  assert.equal(j.verdict, 'ALARM');
  assert.equal(j.kind, 'missing');
});

test('judge: a probe answering 403 / 503 / unreachable is an ALARM that names the answer', () => {
  const cases = [
    [{ status: 403, code: 'CLIENT_DOMAIN_API_FENCED' }, /403 CLIENT_DOMAIN_API_FENCED/],
    [{ status: 503, code: 'SECRET_MISSING' }, /503 SECRET_MISSING/],
    [{ status: 200, code: '' }, /answered 200,/],
    [{ error: 'fetch failed: ENOTFOUND' }, /no answer \(fetch failed: ENOTFOUND\)/],
    [undefined, /no answer/],
  ];
  for (const [probe, re] of cases) {
    const j = watch.judge({ resend: list(hook(GOOD)), probes: { [GOOD]: probe } });
    assert.equal(j.verdict, 'ALARM', JSON.stringify(probe));
    assert.match(j.reason, re);
  }
});

test('judge: Resend unreadable is CANNOT TELL, exit 2, never a pass', () => {
  for (const resend of [{ error: 'RESEND_API_KEY is not set' }, { error: 'Resend answered 401' }, undefined]) {
    const j = watch.judge({ resend, probes: {} });
    assert.equal(j.verdict, 'CANNOT TELL');
    assert.equal(watch.EXIT[j.verdict], 2);
  }
});

test('a list given as a bare array is read too', () => {
  const j = watch.judge({ resend: { list: [hook(GOOD)] }, probes: { [GOOD]: HEALTHY } });
  assert.equal(j.verdict, 'OK');
});

test('plan: once per 6h, one all-clear', () => {
  const NOW = Date.parse('2026-12-19T12:00:00Z');
  assert.equal(watch.plan({ verdict: 'ALARM', alarmAt: '', now: NOW }).action, 'post');
  assert.equal(watch.plan({ verdict: 'ALARM', alarmAt: new Date(NOW - 3600e3).toISOString(), now: NOW }).action, 'none');
  assert.equal(watch.plan({ verdict: 'CANNOT TELL', alarmAt: '', now: NOW }).action, 'post');
  assert.equal(watch.plan({ verdict: 'OK', anyOpen: true, now: NOW }).action, 'clear');
  assert.equal(watch.plan({ verdict: 'OK', anyOpen: false, now: NOW }).action, 'none');
});

test('the bus messages carry no key, secret or body', () => {
  const j = watch.judge({ resend: list(hook(WWW)), probes: { [WWW]: { status: 403, code: 'CLIENT_DOMAIN_API_FENCED' } } });
  const text = watch.renderAlarm({ judged: j, node: 'mac-mini', at: 'x' });
  assert.match(text, /NOT reaching StarCaster/);
  assert.match(text, /www\.starcaster\.pro/);
  assert.doesNotMatch(text, /re_[A-Za-z0-9]|whsec_|Bearer/);
  assert.match(watch.renderAlarm({ judged: watch.judge({ resend: { error: 'x' } }), node: 'n', at: 'x' }), /not a pass/);
  assert.match(watch.renderClear({ judged: { reason: 'ok' }, node: 'n', at: 'x' }), /can reach StarCaster again/);
});

test('the relay runs it on every wake, before its own ownership check, guarded by || true', () => {
  const ROOT = path.resolve(__dirname, '../..');
  const runner = fs.readFileSync(path.join(ROOT, 'scripts/run_bus_relay.sh'), 'utf8');
  const line = runner.indexOf('npm run --silent inbound-mail-watch -- --scheduled || true');
  assert.ok(line > 0, 'run_bus_relay.sh must call inbound-mail-watch --scheduled || true');
  assert.ok(line < runner.indexOf('npm run --silent clickup -- bus-relay'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts['inbound-mail-watch']);
});

test('a dry-run against a www address says ALARM, names the fence, and posts and stamps nothing', () => {
  const ROOT = path.resolve(__dirname, '../..');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'imw-'));
  const http = require('node:http');
  // A local stand-in for the fenced address: 403 CLIENT_DOMAIN_API_FENCED.
  const server = http.createServer((req, res) => {
    res.writeHead(403, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, code: 'CLIENT_DOMAIN_API_FENCED' }));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)).then(() => {
    const url = `http://127.0.0.1:${server.address().port}/api/webhooks/resend/inbound`;
    return new Promise((resolve) => {
      const child = require('node:child_process').spawn(process.execPath,
        ['scripts/inbound_mail_watch.mjs', '--check', '--dry-run', '--url', url],
        { cwd: ROOT, env: { ...process.env, HOME: home } });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
      child.on('close', (status) => { server.close(); resolve({ status, out }); });
    });
  }).then(({ status, out }) => {
    assert.equal(status, 1, out);
    assert.match(out, /ALARM/);
    assert.match(out, /403 CLIENT_DOMAIN_API_FENCED/);
    assert.match(out, /would post to the bus/);
    const stampDir = require('../../lib/nodeHeartbeat.js').heartbeatDir(home);
    assert.equal(fs.existsSync(stampDir) && fs.readdirSync(stampDir).length > 0, false, 'a dry run must not stamp');
  });
});

test('--check --url WITHOUT --dry-run is still a rehearsal: no post attempted, no stamp written (review of SC-1048)', () => {
  const ROOT = path.resolve(__dirname, '../..');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'imw-'));
  const http = require('node:http');
  const server = http.createServer((req, res) => {
    res.writeHead(403, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, code: 'CLIENT_DOMAIN_API_FENCED' }));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)).then(() => {
    const url = `http://127.0.0.1:${server.address().port}/api/webhooks/resend/inbound`;
    return new Promise((resolve) => {
      const child = require('node:child_process').spawn(process.execPath,
        ['scripts/inbound_mail_watch.mjs', '--check', '--url', url],
        { cwd: ROOT, env: { ...process.env, HOME: home } });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
      child.on('close', (status) => { server.close(); resolve({ status, out }); });
    });
  }).then(({ status, out }) => {
    assert.equal(status, 1, out);
    assert.match(out, /would post to the bus/);
    assert.doesNotMatch(out, /posted to the bus|could NOT post/);
    const stampDir = require('../../lib/nodeHeartbeat.js').heartbeatDir(home);
    assert.equal(fs.existsSync(stampDir) && fs.readdirSync(stampDir).length > 0, false, 'a rehearsal must not stamp');
  });
});
