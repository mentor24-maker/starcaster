import React, { useState } from 'react';

/**
 * Assets › Footage › a recording session's "Script" line (SC-985): which saved
 * teleprompter script it was read from, with a picker and Clear.
 *
 * The session stores the script's ID. The title shown is the script's current
 * one, resolved by the server on every read, so renaming a script on the
 * Teleprompter screen shows here with no further step. A deleted script leaves
 * the recording alone and reads "none".
 *
 * Three states the line must not blur (lib/studioFootage.js, routes/studio.js
 * scriptLinkView): `ready`, `not-set-up` (the database update has not been run,
 * so a picker would only fail), and `unreadable` (the database did not answer —
 * which is not the same as "nothing is set up").
 *
 * Server half: routes/studioSessionScript.js.
 */

export type ScriptLink = {
  state: 'ready' | 'not-set-up' | 'unreadable';
  scripts: { id: string; title: string }[];
  error: string;
};

type Api = (path: string, options?: RequestInit) => Promise<Record<string, any>>;

function getApi(): Api | null {
  const app = (window as unknown as { App?: { api?: Api } }).App;
  return typeof app?.api === 'function' ? app.api : null;
}

/** The words for a session's script line when there is no picker to show. */
export function scriptLineSentence(link: ScriptLink | undefined): string {
  if (!link) return '';
  if (link.state === 'not-set-up') {
    return 'Tying this recording to a script needs a database update that has not been run yet (docs/SQL/video_session_script_link.sql). Everything else here works as usual.';
  }
  if (link.state === 'unreadable') {
    return `The saved scripts could not be read${link.error ? `: ${link.error}` : '.'}`;
  }
  return '';
}

export default function SessionScript({ sessionId, scriptId, scriptTitle, link, onChanged }: {
  sessionId: string;
  scriptId: string;
  scriptTitle: string;
  link: ScriptLink | undefined;
  onChanged: () => void;
}): React.ReactElement | null {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!link) return null;

  const blocked = scriptLineSentence(link);
  if (blocked) {
    return (
      <p className="studio-footage-script" data-script-state={link.state}>
        <strong>Script:</strong> {blocked}
      </p>
    );
  }

  async function choose(next: string | null) {
    const api = getApi();
    if (!api) {
      setError('The admin app is still loading — try again in a moment.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = await api(`/api/studio/sessions/${encodeURIComponent(sessionId)}/script`, {
        method: 'POST',
        body: JSON.stringify({ scriptId: next }),
      });
      if (!body?.ok) {
        setError(body?.error?.message || 'The script was not saved.');
      } else {
        onChanged();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The script was not saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="studio-footage-script" data-script-state="ready">
      <span>
        <strong>Script:</strong> {scriptId ? scriptTitle || 'a saved script' : 'none'}
      </span>
      {link.scripts.length ? (
        <select
          className="studio-footage-script-pick"
          aria-label="Script this recording was read from"
          value=""
          disabled={busy}
          onChange={(e) => { if (e.target.value) void choose(e.target.value); }}
        >
          <option value="">{scriptId ? 'Change script…' : 'Choose a script…'}</option>
          {link.scripts.filter((s) => s.id !== scriptId).map((s) => (
            <option key={s.id} value={s.id}>{s.title}</option>
          ))}
        </select>
      ) : (
        <span className="studio-footage-script-none">
          No saved scripts yet — save one on the Teleprompter screen.
        </span>
      )}
      {scriptId ? (
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void choose(null)}>Clear</button>
      ) : null}
      {error ? <span role="alert" className="studio-footage-script-error">{error}</span> : null}
    </div>
  );
}
