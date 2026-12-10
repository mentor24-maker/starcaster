'use strict';

/**
 * What each recording cost in AI (SC-969): usage rows added up by the
 * recording they were for. Pure: lib/studioRecordingCostStore.js reads.
 *
 * Every paid Reel Spinner call writes `metadata.source_id` (lib/aiUsage.js).
 * A call on a model with no rate (lib/aiPricing.js) is counted and called
 * unpriced; it is never added as $0.
 */

const { priceCall } = require('./aiPricing');

const STEPS = {
  studio_reel_moments: 'Scoring moments',
  studio_recut: 'Re-cut',
  studio_youtube_copy: 'YouTube text',
};

const emptyTally = () => ({ calls: 0, costUsd: 0, unpricedCalls: 0 });

/** One usage row as the screens list it. `costUsd` is null when it has no price. */
function callOf(row) {
  const m = (row && row.metadata) || {};
  const priced = priceCall({
    provider: row && row.provider,
    model: m.model,
    promptTokens: m.prompt_tokens,
    completionTokens: m.completion_tokens,
    cachedTokens: m.cached_tokens,
    onDate: String((row && row.created_at) || '').slice(0, 10) || undefined,
  });
  return {
    step: STEPS[m.feature] || String(m.feature || 'unknown step'),
    model: String(m.model || 'unknown'),
    inputTokens: (Number(m.prompt_tokens) || 0) + (Number(m.cached_tokens) || 0),
    outputTokens: Number(m.completion_tokens) || 0,
    costUsd: priced.priced ? priced.costUsd : null,
    at: String((row && row.created_at) || ''),
  };
}

/**
 * @returns {{ bySource: Record<string, {calls, costUsd, unpricedCalls, items}>,
 *             since: string }} `since` is the oldest tagged row's time ('' when
 *   there is none): before it, no call named its recording.
 */
function costByRecording(rows) {
  const bySource = {};
  let since = '';
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = String(row?.metadata?.source_id || '').toLowerCase();
    if (!id) continue;
    const call = callOf(row);
    const tally = bySource[id] || (bySource[id] = { ...emptyTally(), items: [] });
    tally.calls += 1;
    if (call.costUsd === null) tally.unpricedCalls += 1;
    else tally.costUsd += call.costUsd;
    tally.items.push(call);
    if (call.at && (!since || Date.parse(call.at) < Date.parse(since))) since = call.at;
  }
  for (const tally of Object.values(bySource)) tally.items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { bySource, since };
}

module.exports = { costByRecording, callOf, STEPS };
