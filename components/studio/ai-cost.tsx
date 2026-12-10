import React from 'react';

/**
 * Footage › AI cost per recording (SC-969): "AI cost: $0.04 (3 calls)", and the
 * calls behind it on a click. A call with no known price says "not priced", and
 * a recording from before tracking says so; neither ever reads as $0.
 * Data: `aiCost` on GET /api/studio/footage (lib/studioRecordingCost.js).
 */

export type AiCall = {
  step: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  at: string;
};

export type AiCostTally = { calls: number; costUsd: number; unpricedCalls: number; items: AiCall[] };

export type AiCosts = {
  bySource: Record<string, AiCostTally>;
  /** The day calls started naming their recording (the server's FIRST_POSSIBLE). */
  since: string;
  truncated?: boolean;
};

const TIME_ZONE = 'America/Denver';

export function dollars(usd: number): string {
  // Under a cent still has to read as something: $0.004, not $0.00 or $0.000.
  if (usd > 0 && usd < 0.001) return '<$0.001';
  return usd > 0 && usd < 0.00995 ? `$${usd.toFixed(3)}` : `$${usd.toFixed(2)}`;
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { timeZone: TIME_ZONE, month: 'short', day: 'numeric', year: 'numeric' });
}

export function mountainTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'time not recorded';
  return `${d.toLocaleString('en-US', { timeZone: TIME_ZONE, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} Mountain`;
}

/** Could this recording have had calls that no row ties to it? */
function olderThanTracking(costs: AiCosts, addedAt?: string): boolean {
  return Boolean(addedAt) && Date.parse(addedAt as string) < Date.parse(costs.since);
}

/** The one line a recording shows. */
export function aiCostText(costs: AiCosts | null | undefined, sourceId: string, addedAt?: string): string {
  if (!costs) return 'AI cost could not be read';
  const tally = costs.bySource[sourceId.toLowerCase()];
  if (!tally) {
    return olderThanTracking(costs, addedAt) ? `AI cost: not tracked before ${day(costs.since)}` : 'AI cost: no AI calls yet';
  }
  const calls = `${tally.calls} call${tally.calls === 1 ? '' : 's'}`;
  if (tally.unpricedCalls === tally.calls) return `AI cost: not priced (${calls})`;
  const unpriced = tally.unpricedCalls ? `, ${tally.unpricedCalls} not priced` : '';
  return `AI cost: ${dollars(tally.costUsd)} (${calls}${unpriced})`;
}

export function AiCostCell({ costs, sourceId, addedAt, open, onOpen }: {
  costs: AiCosts | null | undefined;
  sourceId: string;
  addedAt?: string;
  open: boolean;
  onOpen: () => void;
}): React.ReactElement {
  const text = aiCostText(costs, sourceId, addedAt);
  // The words are plain text that wraps; the button stays a one-line button.
  return (
    <div className="studio-footage-cost">
      <span className="studio-footage-cost-text">{text}</span>
      {costs?.bySource[sourceId.toLowerCase()] ? (
        <button type="button" className="btn btn-sm studio-footage-cost-open" data-testid="studio-ai-cost-open" aria-expanded={open} onClick={onOpen}>
          Show Calls
        </button>
      ) : null}
    </div>
  );
}

export function AiCostList({ costs, sourceId, addedAt, fileName, onClose }: {
  costs: AiCosts;
  sourceId: string;
  addedAt?: string;
  fileName: string;
  onClose: () => void;
}): React.ReactElement | null {
  const tally = costs.bySource[sourceId.toLowerCase()];
  if (!tally) return null;
  const name = fileName || 'this file';
  return (
    <div className="studio-footage-transcript" role="region" aria-label={`AI calls for ${name}`}>
      <div className="studio-footage-transcript-head">
        <h4>{`AI calls for ${name}`}</h4>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
      <ul className="studio-footage-cost-lines" data-testid="studio-ai-cost-lines">
        {tally.items.map((call, i) => (
          <li key={i}>
            {`${call.step} · ${call.model} · ${call.inputTokens.toLocaleString('en-US')} tokens in, `
              + `${call.outputTokens.toLocaleString('en-US')} out · `
              + `${call.costUsd === null ? 'not priced' : dollars(call.costUsd)} · ${mountainTime(call.at)}`}
          </li>
        ))}
      </ul>
      {olderThanTracking(costs, addedAt) ? (
        <p className="studio-footage-file-note">{`Calls made for this file before ${day(costs.since)} were not tracked and are not in this total.`}</p>
      ) : null}
    </div>
  );
}
