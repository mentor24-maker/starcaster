'use strict';

/**
 * Reel Spinner's daily AI limit (SC-968): the one place that says how much was
 * spent today and whether that is the limit. The Studio worker and the Footage
 * screen both ask here, so they cannot disagree. Pure: no database, no clock
 * of its own (lib/videoStudioDailyLimitStore.js does the reading).
 *
 * "Today" is the Mountain-time day. A call this app has no rate for
 * (lib/aiPricing.js) still counts toward the call limit, and is reported as
 * unpriced, never as $0.
 */

const { priceCall } = require('./aiPricing');

const TIME_ZONE = 'America/Denver';
const FEATURES = ['studio_reel_moments', 'studio_recut', 'studio_youtube_copy', 'studio_broll_label'];
const DEFAULT_LIMIT_USD = 1;
const DEFAULT_LIMIT_CALLS = 20;

const PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function mountainParts(ms) {
  const p = Object.fromEntries(PARTS.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** `{ day: 'YYYY-MM-DD', since: ISO instant of that day's Mountain midnight }`. */
function mountainDay(now = Date.now()) {
  const { day } = mountainParts(now);
  const utcMidnight = Date.parse(`${day}T00:00:00Z`);
  // Mountain is UTC-6 in summer and UTC-7 in winter; midnight is one of the two.
  for (const hours of [6, 7]) {
    const at = utcMidnight + hours * 3600000;
    const got = mountainParts(at);
    if (got.day === day && got.time === '00:00') return { day, since: new Date(at).toISOString() };
  }
  return { day, since: new Date(utcMidnight + 6 * 3600000).toISOString() };
}

/** Add up usage rows (`observe_usage_logs`: provider, metadata, created_at). */
function addUp(rows) {
  let spentUsd = 0;
  const unpriced = [];
  for (const row of rows) {
    const m = (row && row.metadata) || {};
    const priced = priceCall({
      provider: row && row.provider,
      model: m.model,
      promptTokens: m.prompt_tokens,
      completionTokens: m.completion_tokens,
      cachedTokens: m.cached_tokens,
      onDate: String((row && row.created_at) || '').slice(0, 10) || undefined,
    });
    if (priced.priced) spentUsd += priced.costUsd;
    else unpriced.push(String(m.model || (row && row.provider) || 'unknown model'));
  }
  return { calls: rows.length, spentUsd, unpricedCalls: unpriced.length, unpricedModels: [...new Set(unpriced)] };
}

function money(usd) {
  const n = Number(usd) || 0;
  // Under a cent still has to read as something: $0.004, not $0.00.
  return n > 0 && n < 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`;
}

/** Which limit has been reached: 'usd', 'calls' or '' (neither). */
function reached(spend, limits) {
  if (spend.spentUsd >= limits.limitUsd) return 'usd';
  if (spend.calls >= limits.limitCalls) return 'calls';
  return '';
}

/** "$1.00" or "20 calls": the limit that was hit, as the bus and screen name it. */
function limitName(which, limits) {
  return which === 'calls' ? `${limits.limitCalls} calls` : money(limits.limitUsd);
}

module.exports = { mountainDay, addUp, reached, limitName, money, FEATURES, DEFAULT_LIMIT_USD, DEFAULT_LIMIT_CALLS, TIME_ZONE };
