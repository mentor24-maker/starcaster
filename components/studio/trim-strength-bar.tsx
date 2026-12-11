import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useReloadOnShow } from './use-reload-on-show';

/**
 * How hard Reel Spinner trims (SC-986): Gentle / Normal / Tight. Reads and sets
 * /api/studio/trim-strength; the Mac Mini's Studio worker reads the same
 * column when it cuts a recording. It applies to recordings cut AFTER the
 * change; nothing already cut is re-cut.
 */

export type Trim = 'gentle' | 'normal' | 'tight';

const PATH = '/api/studio/trim-strength';
const PROJECT_SWITCH_EVENT = 'projectContext:session-changed';

const SENTENCES: Record<Trim, string> = {
  gentle: 'Gentle: only silences over 1.5 seconds are shortened, to 0.8 seconds, and a little quiet is left around a removed "um".',
  normal: 'Normal: silences over 1 second are shortened to half a second.',
  tight: 'Tight: silences over 0.7 seconds are shortened to about a third of a second.',
};

export function trimSentence(trim: Trim): string {
  return `${SENTENCES[trim]} Applies to recordings cut from now on.`;
}

function isTrim(v: unknown): v is Trim {
  return v === 'gentle' || v === 'normal' || v === 'tight';
}

function getApi(): ((path: string, init?: Record<string, unknown>) => Promise<any>) | null {
  const app = (window as unknown as { App?: { api?: unknown } }).App;
  return typeof app?.api === 'function' ? (app.api as any) : null;
}

export default function TrimStrengthBar(): React.ReactElement {
  const [trim, setTrim] = useState<Trim | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const hostRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const api = getApi();
    if (!api) { setError('The admin app is still loading — try again in a moment.'); return; }
    const fail = (why: string) => setError(`The Trimming choice could not be read (${why}), so new recordings are cut on Normal.`);
    try {
      const body = await api(PATH);
      if (mine !== seq.current) return;
      if (!body?.ok || !isTrim(body.data?.strength)) { fail(body?.error?.message || 'no answer'); setTrim(null); return; }
      setError('');
      setTrim(body.data.strength);
    } catch (err) {
      if (mine !== seq.current) return;
      fail(err instanceof Error ? err.message : 'no answer');
      setTrim(null);
    }
  }, []);

  useEffect(() => {
    void load();
    const onSwitch = () => { seq.current += 1; setTrim(null); setError(''); void load(); };
    window.addEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    return () => window.removeEventListener(PROJECT_SWITCH_EVENT, onSwitch);
  }, [load]);

  useReloadOnShow(hostRef, load);

  const choose = async (next: Trim) => {
    const api = getApi();
    if (!api) return;
    setBusy(true);
    try {
      const body = await api(PATH, { method: 'PUT', body: JSON.stringify({ strength: next }) });
      if (!body?.ok || !isTrim(body.data?.strength)) setError(body?.error?.message || 'The choice was not saved.');
      else { setError(''); setTrim(body.data.strength); }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The choice was not saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={hostRef} className="studio-ai-modes" data-testid="studio-trim" role="group" aria-label="How hard Reel Spinner trims">
      <label className="studio-ai-mode">
        <span>Trimming</span>
        <select
          value={trim || 'normal'}
          disabled={busy || !trim}
          data-testid="studio-trim-select"
          onChange={(e) => { if (isTrim(e.target.value)) void choose(e.target.value); }}
        >
          <option value="gentle">Gentle</option>
          <option value="normal">Normal</option>
          <option value="tight">Tight</option>
        </select>
      </label>
      <span data-testid="studio-trim-status">
        {trim ? trimSentence(trim) : (error || 'Reading the Trimming choice…')}
      </span>
      {trim && error ? <span role="alert"> {error}</span> : null}
    </div>
  );
}
