import React, { useCallback, useEffect, useRef, useState } from 'react';
import { STEP_LABELS, type Modes } from './ai-modes-bar';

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
// Same event footage-panel.tsx listens to (not imported: that file imports this one).
const PROJECT_SWITCH_EVENT = 'projectContext:session-changed';
// The worker updates the "N jobs waiting" count about once a minute.
const REFRESH_MS = 60_000;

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

/**
 * What is true while AI is not paused. Names only the steps on Auto, so it
 * cannot contradict the Auto / Manual line under it. Choices not read yet (or
 * unreadable, when the worker holds every paid step) claim nothing.
 */
export function runningSentence(modes: Modes | null | undefined, held = false): string {
  if (held) return 'AI is not paused, but the daily limit below is holding paid jobs.';
  if (!modes) return 'AI is not paused.';
  const auto = STEP_LABELS.filter((s) => modes[s.key] === 'auto').map((s) => s.running);
  if (!auto.length) return 'AI is not paused, but every paid step is Manual, so none starts until you press its button.';
  const last = auto.pop();
  const names = auto.length ? `${auto.join(', ')} and ${last}` : last;
  return `AI is running: ${names} start${auto.length || last === 're-cuts' ? '' : 's'} automatically.`;
}

export default function AiPauseBar({ modes, held }: { modes?: Modes | null; held?: boolean }): React.ReactElement {
  const [state, setState] = useState<AiPause | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const api = getApi();
    if (!api) { setError('The admin app is still loading — try again in a moment.'); return; }
    try {
      const body = await api(PATH);
      if (mine !== seq.current) return; // a newer read (or a project switch) superseded this one
      if (!body?.ok) { setError(body?.error?.message || 'The Pause AI switch could not be read.'); setState(null); return; }
      setError('');
      setState(body.data as AiPause);
    } catch (err) {
      if (mine !== seq.current) return;
      setError(err instanceof Error ? err.message : 'The Pause AI switch could not be read.');
      setState(null);
    }
  }, []);

  // Read when the Footage page is shown (the app mounts before sign-in), every
  // minute while it is on screen, and again on a project switch.
  useEffect(() => {
    const page = hostRef.current?.closest('.app-page') ?? null;
    const visible = () => !page || !page.classList.contains('hidden');
    if (visible()) void load();
    const timer = window.setInterval(() => { if (visible()) void load(); }, REFRESH_MS);
    let observer: MutationObserver | null = null;
    if (page && typeof MutationObserver !== 'undefined') {
      let was = visible();
      observer = new MutationObserver(() => {
        const now = visible();
        if (now && !was) void load();
        was = now;
      });
      observer.observe(page, { attributes: true, attributeFilter: ['class'] });
    }
    const onSwitch = () => {
      seq.current += 1; // drop any read still in flight for the old project
      setState(null);
      setError('');
      if (visible()) void load();
    };
    window.addEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    return () => {
      window.clearInterval(timer);
      observer?.disconnect();
      window.removeEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    };
  }, [load]);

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
    <div ref={hostRef} className="studio-ai-pause" data-testid="studio-ai-pause" role="group" aria-label="Pause AI">
      {state ? (
        <>
          <button type="button" className="btn" aria-pressed={state.paused} disabled={busy}
            data-testid="studio-ai-pause-toggle" onClick={() => void flip()}>
            {state.paused ? 'Resume AI' : 'Pause AI'}
          </button>
          <span data-testid="studio-ai-pause-status">
            {state.paused
              ? pausedSentence(state)
              : runningSentence(modes, held)}
          </span>
        </>
      ) : (
        <span data-testid="studio-ai-pause-status">{error || 'Reading the Pause AI switch…'}</span>
      )}
      {state && error ? <span role="alert"> {error}</span> : null}
    </div>
  );
}
