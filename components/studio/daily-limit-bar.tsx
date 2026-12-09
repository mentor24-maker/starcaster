import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useReloadOnShow } from './use-reload-on-show';

/**
 * Reel Spinner's daily AI limit (SC-968): today's spend against it, and the two
 * numbers that set it. Reads and sets /api/studio/daily-limit; the Mac Mini's
 * Studio worker counts the same usage rows before every paid call.
 */

export type DailyLimit = {
  limitUsd: number;
  limitCalls: number;
  canSave: boolean;
  spentUsd: number | null;
  calls: number | null;
  unpricedCalls: number;
  unpricedModels: string[];
  reached: 'usd' | 'calls' | '';
  spendError: string;
};

const PATH = '/api/studio/daily-limit';
const PROJECT_SWITCH_EVENT = 'projectContext:session-changed';
const REFRESH_MS = 60_000;

function getApi(): ((path: string, init?: Record<string, unknown>) => Promise<any>) | null {
  const app = (window as unknown as { App?: { api?: unknown } }).App;
  return typeof app?.api === 'function' ? (app.api as any) : null;
}

function money(n: number): string {
  return n > 0 && n < 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`;
}

/** What today looks like, in one sentence. An unread spend is never shown as $0. */
export function spendSentence(d: DailyLimit): string {
  if (d.spendError || d.spentUsd === null || d.calls === null) {
    return `Today's AI spend could not be read (${d.spendError || 'no answer'}), so it counts as over the limit and paid jobs are waiting.`;
  }
  const unpriced = d.unpricedCalls
    ? ` ${d.unpricedCalls} call${d.unpricedCalls === 1 ? ' is' : 's are'} unpriced (${d.unpricedModels.join(', ')}): counted as calls, not in the dollars.`
    : '';
  const used = `Today: ${money(d.spentUsd)} of ${money(d.limitUsd)}, ${d.calls} of ${d.limitCalls} AI calls.`;
  const held = d.reached ? ' Limit reached: paid jobs are waiting until tomorrow (midnight Mountain time).' : '';
  return `${used}${held}${unpriced}`;
}

export default function DailyLimitBar({ onHeld }: { onHeld?: (held: boolean) => void }): React.ReactElement {
  const [data, setData] = useState<DailyLimit | null>(null);
  const [usd, setUsd] = useState('');
  const [calls, setCalls] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const seq = useRef(0);
  const dirty = useRef(false);

  useEffect(() => { onHeld?.(Boolean(data && (data.reached || data.spendError))); }, [data, onHeld]);

  const show = useCallback((d: DailyLimit) => {
    setData(d);
    // A refresh must not overwrite numbers being typed.
    if (!dirty.current) { setUsd(d.limitUsd.toFixed(2)); setCalls(String(d.limitCalls)); }
  }, []);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const api = getApi();
    if (!api) { setError('The admin app is still loading — try again in a moment.'); return; }
    try {
      const body = await api(PATH);
      if (mine !== seq.current) return;
      if (!body?.ok) { setError(body?.error?.message || 'The daily AI limit could not be read.'); setData(null); return; }
      setError('');
      show(body.data as DailyLimit);
    } catch (err) {
      if (mine !== seq.current) return;
      setError(err instanceof Error ? err.message : 'The daily AI limit could not be read.');
      setData(null);
    }
  }, [show]);

  useEffect(() => {
    const page = hostRef.current?.closest('.app-page') ?? null;
    const visible = () => !page || !page.classList.contains('hidden');
    if (visible()) void load();
    const timer = window.setInterval(() => { if (visible()) void load(); }, REFRESH_MS);
    const onSwitch = () => {
      seq.current += 1;
      dirty.current = false;
      setData(null);
      setError('');
      if (visible()) void load();
    };
    window.addEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    };
  }, [load]);

  useReloadOnShow(hostRef, load);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const api = getApi();
    if (!api) return;
    const limitUsd = usd.trim() === '' ? NaN : Math.round(Number(usd) * 100) / 100;
    const limitCalls = calls.trim() === '' ? NaN : Number(calls);
    if (!(limitUsd >= 0) || !(Number.isInteger(limitCalls) && limitCalls >= 0)) {
      setError('Type a dollar amount (0 or more) and a whole number of calls.');
      return;
    }
    setBusy(true);
    try {
      const body = await api(PATH, { method: 'PUT', body: JSON.stringify({ limitUsd, limitCalls }) });
      if (!body?.ok) setError(body?.error?.message || 'The daily limit was not saved.');
      else { dirty.current = false; setError(''); show(body.data as DailyLimit); }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The daily limit was not saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={hostRef} className="studio-ai-limit" data-testid="studio-ai-limit" role="group" aria-label="Daily AI limit">
      {data ? (
        <>
          <form className="studio-ai-limit-form" onSubmit={(e) => void save(e)}>
            <label className="studio-ai-limit-field">
              <span>Daily Limit $</span>
              <input type="number" min="0" step="0.01" value={usd} data-testid="studio-ai-limit-usd"
                onChange={(e) => { dirty.current = true; setUsd(e.target.value); }} />
            </label>
            <label className="studio-ai-limit-field">
              <span>Or AI Calls</span>
              <input type="number" min="0" step="1" value={calls} data-testid="studio-ai-limit-calls"
                onChange={(e) => { dirty.current = true; setCalls(e.target.value); }} />
            </label>
            <button type="submit" className="btn btn-save" disabled={busy || !data.canSave} data-testid="studio-ai-limit-save">Save limit</button>
          </form>
          <span data-testid="studio-ai-limit-status">{spendSentence(data)}</span>
          {data.canSave ? null : (
            <span>The starting limit applies; to change it, the database file docs/SQL/video_studio_daily_limit.sql has to be run.</span>
          )}
        </>
      ) : (
        <span data-testid="studio-ai-limit-status">{error || 'Reading the daily AI limit…'}</span>
      )}
      {data && error ? <span role="alert"> {error}</span> : null}
    </div>
  );
}
