import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useReloadOnShow } from './use-reload-on-show';

/**
 * Auto or Manual for each paid Reel Spinner step (SC-967). Reads and sets
 * /api/studio/step-modes; the Mac Mini's Studio worker reads the same row.
 * Auto is how Reel Spinner has always behaved. Manual holds the step until its
 * button is pressed (Score moments here on a recording, Re-cut now and Write
 * YouTube text on a rough cut).
 */

export type StepKey = 'moments' | 'recut' | 'youtube_copy';
export type Modes = Record<StepKey, 'auto' | 'manual'>;

const PATH = '/api/studio/step-modes';
const PROJECT_SWITCH_EVENT = 'projectContext:session-changed';

export const STEP_LABELS: { key: StepKey; label: string; inSentence: string; running: string }[] = [
  { key: 'moments', label: 'Scoring moments', inSentence: 'scoring moments', running: 'scoring moments' },
  { key: 'recut', label: 'Re-cuts from your note', inSentence: 're-cuts from your note', running: 're-cuts' },
  { key: 'youtube_copy', label: 'YouTube text', inSentence: 'YouTube text', running: 'YouTube text' },
];

function getApi(): ((path: string, init?: Record<string, unknown>) => Promise<any>) | null {
  const app = (window as unknown as { App?: { api?: unknown } }).App;
  return typeof app?.api === 'function' ? (app.api as any) : null;
}

/** One plain sentence for the current choices. */
export function modesSentence(modes: Modes): string {
  const manual = STEP_LABELS.filter((s) => modes[s.key] === 'manual').map((s) => s.inSentence);
  if (!manual.length) return 'Every paid step starts by itself.';
  return `Waiting for your button: ${manual.join(', ')}.`;
}

/** `onModes` hands the saved choices to the Pause AI line above, so the two never disagree. */
export default function AiModesBar({ onModes }: { onModes?: (modes: Modes | null) => void }): React.ReactElement {
  const [modes, setModes] = useState<Modes | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { onModes?.(modes); }, [modes, onModes]);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const api = getApi();
    if (!api) { setError('The admin app is still loading — try again in a moment.'); return; }
    try {
      const body = await api(PATH);
      if (mine !== seq.current) return;
      if (!body?.ok) { setError(body?.error?.message || 'The Auto / Manual choices could not be read.'); setModes(null); return; }
      setError('');
      setModes(body.data as Modes);
    } catch (err) {
      if (mine !== seq.current) return;
      setError(err instanceof Error ? err.message : 'The Auto / Manual choices could not be read.');
      setModes(null);
    }
  }, []);

  useEffect(() => {
    void load();
    const onSwitch = () => { seq.current += 1; setModes(null); setError(''); void load(); };
    window.addEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    return () => window.removeEventListener(PROJECT_SWITCH_EVENT, onSwitch);
  }, [load]);

  useReloadOnShow(hostRef, load);

  const choose = async (step: StepKey, mode: 'auto' | 'manual') => {
    const api = getApi();
    if (!api) return;
    setBusy(true);
    try {
      const body = await api(PATH, { method: 'PUT', body: JSON.stringify({ step, mode }) });
      if (!body?.ok) setError(body?.error?.message || 'The choice was not saved.');
      else { setError(''); setModes(body.data as Modes); }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The choice was not saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={hostRef} className="studio-ai-modes" data-testid="studio-ai-modes" role="group" aria-label="Auto or Manual for each paid step">
      {modes ? (
        <>
          {STEP_LABELS.map(({ key, label }) => (
            <label key={key} className="studio-ai-mode">
              <span>{label}</span>
              <select
                value={modes[key]}
                disabled={busy}
                data-testid={`studio-ai-mode-${key}`}
                onChange={(e) => void choose(key, e.target.value === 'manual' ? 'manual' : 'auto')}
              >
                <option value="auto">Auto</option>
                <option value="manual">Manual</option>
              </select>
            </label>
          ))}
          <span data-testid="studio-ai-modes-status">{modesSentence(modes)}</span>
        </>
      ) : (
        <span data-testid="studio-ai-modes-status">{error || 'Reading the Auto / Manual choices…'}</span>
      )}
      {modes && error ? <span role="alert"> {error}</span> : null}
    </div>
  );
}
