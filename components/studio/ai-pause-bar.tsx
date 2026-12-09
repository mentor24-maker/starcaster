import React, { useCallback, useEffect, useState } from 'react';

/**
 * Reel Spinner's Pause AI switch (SC-965). Reads and sets
 * /api/studio/ai-pause; the Mac Mini's Studio worker reads the same row on
 * every tick. While paused, moments scoring, re-cuts and YouTube text wait and
 * spend nothing; the free steps keep running.
 */

export type AiPause = {
  paused: boolean;
  pausedAt: string | null;
  pausedBy: string;
  waitingJobs: number;
  waitingSeenAt: string | null;
};

const PATH = '/api/studio/ai-pause';

function getApi(): ((path: string, init?: Record<string, unknown>) => Promise<any>) | null {
  const app = (window as unknown as { App?: { api?: unknown } }).App;
  return typeof app?.api === 'function' ? (app.api as any) : null;
}

/** "Dec 9, 2026, 11:28 AM MT" — Mountain time, never UTC. */
export function mountainTime(iso: string | null): string {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return 'an unknown time';
  const text = new Date(ms).toLocaleString('en-US', {
    timeZone: 'America/Denver', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  return `${text} MT`;
}

export function pausedSentence(p: AiPause): string {
  const who = p.pausedBy ? ` by ${p.pausedBy}` : '';
  const n = p.waitingJobs;
  return `AI paused since ${mountainTime(p.pausedAt)}${who}: ${n} job${n === 1 ? '' : 's'} waiting`;
}

export default function AiPauseBar(): React.ReactElement {
  const [state, setState] = useState<AiPause | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const api = getApi();
    if (!api) { setError('The admin app is still loading — try again in a moment.'); return; }
    try {
      const body = await api(PATH);
      if (!body?.ok) { setError(body?.error?.message || 'The Pause AI switch could not be read.'); setState(null); return; }
      setError('');
      setState(body.data as AiPause);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The Pause AI switch could not be read.');
      setState(null);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const flip = async () => {
    const api = getApi();
    if (!api || !state) return;
    setBusy(true);
    try {
      // Re-read first: the worker or another tab may have changed it since mount.
      const fresh = await api(PATH);
      const current = fresh?.ok ? (fresh.data as AiPause) : state;
      const body = await api(PATH, { method: 'PUT', body: JSON.stringify({ paused: !current.paused }) });
      if (!body?.ok) setError(body?.error?.message || 'The switch was not saved.');
      else { setError(''); setState(body.data as AiPause); }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The switch was not saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="studio-ai-pause" data-testid="studio-ai-pause" role="group" aria-label="Pause AI">
      {state ? (
        <>
          <button type="button" className="btn" aria-pressed={state.paused} disabled={busy}
            data-testid="studio-ai-pause-toggle" onClick={() => void flip()}>
            {state.paused ? 'Resume AI' : 'Pause AI'}
          </button>
          <span data-testid="studio-ai-pause-status">
            {state.paused
              ? pausedSentence(state)
              : 'AI is running: moments, re-cuts and YouTube text are being scored automatically.'}
          </span>
        </>
      ) : (
        <span data-testid="studio-ai-pause-status">{error || 'Reading the Pause AI switch…'}</span>
      )}
      {state && error ? <span role="alert"> {error}</span> : null}
    </div>
  );
}
