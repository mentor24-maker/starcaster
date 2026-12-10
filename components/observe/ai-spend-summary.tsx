import React, { useCallback, useRef, useState } from 'react';
import { useLoadWhenShown } from '../settings/ai-quota-page';
import { dollars } from '../studio/ai-cost';

/**
 * Observe › Dashboard — one line about AI spend, linking to Settings › AI Quota.
 *
 * The full spend panel used to live here; it moved to the AI Quota page
 * (components/settings/ai-quota-page.tsx, task 86bcvj7k9) so AI spending has
 * one home. This line keeps the number visible where it used to be, and says
 * when that number is partial rather than letting it read as complete.
 */

const SPEND_PATH = '/api/observe/ai-spend';

type AppApi = (path: string, options?: RequestInit) => Promise<Record<string, any>>;

export type RecordingSpend = { sourceId: string; fileName: string; calls: number; costUsd: number; unpricedCalls: number };

export type SpendLine = { totalUsd: number; complete: boolean; pricedCalls: number; unpricedCalls: number; byRecording?: RecordingSpend[] };

/** One recording's line (SC-969). A call with no price is named, never $0. */
export function recordingSpendText(row: RecordingSpend): string {
  const calls = `${row.calls} call${row.calls === 1 ? '' : 's'}`;
  const name = row.fileName || `recording ${row.sourceId.slice(0, 8)}`;
  if (row.unpricedCalls === row.calls) return `${name}: not priced (${calls})`;
  const unpriced = row.unpricedCalls ? `, ${row.unpricedCalls} not priced` : '';
  return `${name}: ${dollars(row.costUsd)} (${calls}${unpriced})`;
}

export function spendSummaryText(spend: SpendLine): string {
  const total = `$${(Number(spend.totalUsd) || 0).toFixed(2)}`;
  const calls = (Number(spend.pricedCalls) || 0) + (Number(spend.unpricedCalls) || 0);
  const partial = spend.complete ? '' : ' (incomplete — some calls could not be priced)';
  return `AI spend, last 30 days: ${total}${partial} across ${calls} AI call${calls === 1 ? '' : 's'}.`;
}

function openAiQuota(event: React.MouseEvent) {
  const app = (window as unknown as { App?: any }).App;
  if (typeof app?.setActivePage !== 'function') return;
  event.preventDefault();
  app.setActivePage('settingsAiQuotaPage');
}

export default function AiSpendSummary(): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [recordings, setRecordings] = useState<RecordingSpend[]>([]);
  const [text, setText] = useState('Loading AI spend…');

  const load = useCallback(() => {
    const app = (window as unknown as { App?: { api?: AppApi } }).App;
    const api = app?.api;
    if (typeof api !== 'function') {
      setText('AI spend could not be read: the admin app is not ready.');
      return;
    }
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    api(`${SPEND_PATH}?since=${encodeURIComponent(since)}`)
      .then((res) => {
        if (res && res.ok === false) setText(`AI spend could not be read: ${String(res?.error?.message || 'unknown error')}`);
        else {
          const spend = (res?.data || res) as SpendLine;
          setText(spendSummaryText(spend));
          setRecordings(spend.byRecording || []);
        }
      })
      .catch((err) => setText(`AI spend could not be read: ${err instanceof Error ? err.message : 'unknown error'}`));
  }, []);

  useLoadWhenShown(hostRef, load);

  return (
    <div ref={hostRef}>
      <p className="ai-spend-summary">
        {text}{' '}
        <a href="#page=settingsAiQuotaPage" onClick={openAiQuota}>
          Everything about AI spend, including the Mac Mini’s jobs: Settings › AI Quota
        </a>
      </p>
      {recordings.length ? (
        <details className="ai-spend-recordings">
          <summary>{`Reel Spinner by recording, last 30 days (${recordings.length})`}</summary>
          <ul>
            {recordings.map((row) => <li key={row.sourceId}>{recordingSpendText(row)}</li>)}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
