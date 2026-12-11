import React, { useCallback, useEffect, useRef, useState } from 'react';
import TeleprompterStage from './teleprompter-stage';
import { ACCEPTED_FILES, readScriptFile } from './teleprompter-doc';
import {
  createSavedScript,
  deleteSavedScript,
  listSavedScripts,
  updateSavedScript,
  type LibraryFailureKind,
  type SavedScript,
} from './teleprompter-library';
import { useReloadOnShow } from './use-reload-on-show';
import {
  COUNTDOWNS,
  LIMITS,
  cleanSettings,
  countWords,
  loadOffered,
  loadOpenId,
  loadScript,
  loadSettings,
  readSeconds,
  readTimeText,
  saveOffered,
  saveOpenId,
  saveScript,
  saveSettings,
  type TeleprompterScript,
  type TeleprompterSettings,
} from './teleprompter-settings';

/**
 * Assets › Teleprompter — load a script, set how it should look and move, and
 * read it from a full-screen view (SC-982). The first step of Reel Spinner:
 * write it, READ IT, record it, cut it, publish it.
 *
 * A React island in the frozen vanilla app, mounted into
 * #studioTeleprompterReactRoot by react-entry.js.
 *
 * TWO PLACES A SCRIPT LIVES (SC-984). The BOX is this browser's draft: it is
 * kept on every keystroke, so reading never waits on a network and a reload
 * brings it back. SAVED SCRIPTS are the project's, in a list that follows him
 * to any device: Save, Save as new, Open, Rename, Delete. The box works with no
 * table and no network. What it must never do is pretend: a save the server
 * refused says it failed and leaves the text in the box (landmine 15), and a
 * table that has not been created says that, in words. Tying a script to the
 * recording made from it is the next slice (docs/STUDIO.md, "Teleprompter").
 *
 *   teleprompter-doc.ts        a file → the words
 *   teleprompter-library.ts    the project's saved scripts (the server calls)
 *   teleprompter-settings.ts   the numbers, the arithmetic, what is remembered
 *   teleprompter-stage.tsx     the full-screen view
 *
 * EMPTY IS EXPLAINED (CLAUDE.md landmine 17): with nothing loaded, the screen
 * says so and says why Start is off. And a script this browser could NOT keep
 * says that too — "it will be here after a reload" is a promise, and a full
 * storage allowance breaks it silently.
 */

type NumberKey = keyof typeof LIMITS;

const NUMBER_FIELDS: { key: NumberKey; label: string; unit: string }[] = [
  { key: 'wpm', label: 'Speed', unit: 'words a minute' },
  { key: 'fontPx', label: 'Text Size', unit: 'pixels' },
  { key: 'lineHeight', label: 'Line Spacing', unit: 'lines' },
  { key: 'widthPct', label: 'Text Width', unit: '% of the screen' },
];

const SHORTCUTS: [string, string][] = [
  ['Space', 'Start or pause (a tap or click does the same)'],
  ['↑ ↓', 'Faster or slower'],
  ['← →', 'Back or forward a few lines'],
  ['Page Up / Page Down', 'Back or forward most of a screen'],
  ['Home', 'Back to the top'],
  ['= and −', 'Bigger or smaller text'],
  ['M', 'Mirror, for a glass teleprompter'],
  ['V', 'Upside down'],
  ['G', 'Reading line on or off'],
  ['F', 'Full screen'],
  ['Esc', 'Close'],
];

/** What the project's list of saved scripts is doing right now. */
type Library =
  | { state: 'loading' }
  | { state: 'ready'; scripts: SavedScript[] }
  | { state: 'unavailable'; kind: LibraryFailureKind; message: string };

function when(iso: string): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

export default function TeleprompterPanel() {
  const [script, setScript] = useState<TeleprompterScript>(() => loadScript());
  const [library, setLibrary] = useState<Library>({ state: 'loading' });
  // The saved script the box came from, and what the project holds for it.
  const [openId, setOpenId] = useState<string>(() => loadOpenId());
  const [saveNote, setSaveNote] = useState('');
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const [settings, setSettings] = useState<TeleprompterSettings>(() => loadSettings());
  // What is typed in a number box, before it is a valid number: clamping on
  // every keystroke would turn "1" into "60" while he is still typing "140".
  const [typed, setTyped] = useState<Partial<Record<NumberKey, string>>>({});
  const [kept, setKept] = useState(true);
  const [loadedNote, setLoadedNote] = useState('');
  const [loadError, setLoadError] = useState('');
  const [reading, setReading] = useState(false);
  const [open, setOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const loadRun = useRef(0);

  const updateScript = useCallback((next: TeleprompterScript) => {
    setScript(next);
    setKept(saveScript(next));
    setSaveNote('');
    setSaveError('');
  }, []);

  const rememberOpen = useCallback((id: string) => {
    setOpenId(id);
    saveOpenId(id);
  }, []);

  const loadLibrary = useCallback(async () => {
    const res = await listSavedScripts();
    if (!res.ok) {
      setLibrary({ state: 'unavailable', kind: res.kind, message: res.message });
      return;
    }
    setLibrary({ state: 'ready', scripts: res.data });
    // A saved script that is gone (deleted on another device, or another
    // project) is no longer the one the box is open on.
    setOpenId((current) => {
      if (current && !res.data.some((s) => s.id === current)) {
        saveOpenId('');
        return '';
      }
      return current;
    });
    // The old, browser-only script is offered to the project ONCE.
    if (!loadOffered()) {
      saveOffered();
      const draft = loadScript();
      const already = res.data.some((s) => s.body === draft.text);
      if (!loadOpenId() && countWords(draft.text) > 0 && !already) setOffer(true);
    }
  }, []);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);
  useReloadOnShow(hostRef, loadLibrary);

  const saved = library.state === 'ready' ? library.scripts.find((s) => s.id === openId) || null : null;
  const savedAs = (res: SavedScript) => {
    rememberOpen(res.id);
    setSaveNote(`Saved "${res.title}" to the project.`);
    setSaveError('');
  };
  const failed = (what: string, message: string) => {
    setSaveNote('');
    setSaveError(`${what} ${message} The text is still in the box.`);
  };

  /** Save to the open script, or as a new one when none is open. */
  const save = async (asNew: boolean) => {
    if (busy) return;
    setBusy(true);
    setSaveNote('');
    setSaveError('');
    try {
      const res = !asNew && saved
        ? await updateSavedScript(saved.id, { title: script.title, body: script.text })
        : await createSavedScript(script.title, script.text);
      if (!res.ok) {
        failed('The script was NOT saved to the project.', res.message);
        return;
      }
      savedAs(res.data);
      // The project may have named an untitled script; show what it holds.
      setScript((cur) => ({ ...cur, title: res.data.title }));
      saveScript({ title: res.data.title, text: script.text });
      await loadLibrary();
    } finally {
      setBusy(false);
    }
  };

  const dirty = saved ? saved.title !== (script.title.trim() || 'Untitled script') || saved.body !== script.text : false;

  const openSaved = (target: SavedScript) => {
    const unsaved = script.text.trim() !== '' && (saved ? dirty : script.text !== target.body);
    if (unsaved && !window.confirm(`Replace the script in the box with "${target.title}"? Changes not saved to the project will be lost.`)) {
      return;
    }
    updateScript({ title: target.title, text: target.body });
    rememberOpen(target.id);
    setSaveNote(`Opened "${target.title}".`);
  };

  const renameSaved = async (target: SavedScript) => {
    const next = window.prompt('Rename the script to:', target.title);
    if (next === null) return;
    const title = next.trim();
    if (!title || title === target.title) return;
    const res = await updateSavedScript(target.id, { title });
    if (!res.ok) {
      failed('The script was NOT renamed.', res.message);
      return;
    }
    if (target.id === openId) updateScript({ ...script, title: res.data.title });
    setSaveNote(`Renamed to "${res.data.title}".`);
    await loadLibrary();
  };

  const deleteSaved = async (target: SavedScript) => {
    if (!window.confirm(`Delete "${target.title}" from the project? This cannot be undone. The text now in the box is not touched.`)) {
      return;
    }
    const res = await deleteSavedScript(target.id);
    if (!res.ok) {
      failed('The script was NOT deleted.', res.message);
      return;
    }
    if (target.id === openId) rememberOpen('');
    setSaveNote(`Deleted "${target.title}".`);
    await loadLibrary();
  };

  const answerOffer = async (yes: boolean) => {
    setOffer(false);
    if (yes) await save(true);
  };

  const updateSettings = useCallback((next: TeleprompterSettings) => {
    const clean = cleanSettings(next);
    setSettings(clean);
    setTyped({});
    saveSettings(clean);
  }, []);

  // A second tab, or a second window on the same Mac, writes the same storage.
  useEffect(() => {
    const onStorage = () => {
      if (open) return;
      setScript(loadScript());
      setSettings(loadSettings());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [open]);

  const onFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files && event.target.files[0];
    // The same file chosen twice in a row must fire again.
    event.target.value = '';
    if (!file) return;
    const run = (loadRun.current += 1);
    setLoadError('');
    setLoadedNote('');
    setReading(true);
    try {
      const loaded = await readScriptFile(file);
      if (run !== loadRun.current) return;
      const replacing = script.text.trim() !== '' && script.text.trim() !== loaded.text;
      if (replacing && !window.confirm(`Replace the script in the box with "${file.name}"?`)) return;
      updateScript(loaded);
      setLoadedNote(`Loaded "${file.name}".`);
    } catch (err) {
      if (run !== loadRun.current) return;
      setLoadError(err instanceof Error ? err.message : `"${file.name}" could not be read.`);
    } finally {
      if (run === loadRun.current) setReading(false);
    }
  };

  const commitNumber = (key: NumberKey) => {
    const raw = typed[key];
    if (raw === undefined) return;
    updateSettings({ ...settings, [key]: raw.trim() === '' ? settings[key] : Number(raw) });
  };

  const words = countWords(script.text);
  const seconds = readSeconds(words, settings.wpm);
  const hasScript = words > 0;

  return (
    <div className="studio-prompter-panel" data-testid="studio-prompter-panel" ref={hostRef}>
      {offer ? (
        <div className="studio-prompter-offer" role="status" data-testid="studio-prompter-offer">
          <span>Save the script in this browser to the project?</span>
          <button type="button" className="btn btn-save" data-testid="studio-prompter-offer-yes" onClick={() => answerOffer(true)}>
            Save to Project
          </button>
          <button type="button" className="btn" data-testid="studio-prompter-offer-no" onClick={() => answerOffer(false)}>
            No Thanks
          </button>
        </div>
      ) : null}
      <div className="studio-prompter-load">
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPTED_FILES}
          className="studio-prompter-file"
          aria-label="Script file"
          data-testid="studio-prompter-file"
          onChange={onFile}
        />
        <button
          type="button"
          className="btn"
          data-testid="studio-prompter-choose"
          disabled={reading}
          onClick={() => fileInput.current?.click()}
        >
          {reading ? 'Reading…' : 'Choose a File…'}
        </button>
        <span className="studio-prompter-load-note">
          A text file (.txt), Markdown (.md) or Word document (.docx). From Google Docs: File › Download › Microsoft Word,
          or copy the text and paste it below. The file is read on this computer and is not uploaded.
        </span>
      </div>
      {loadedNote ? (
        <p className="studio-prompter-note" role="status" data-testid="studio-prompter-loaded">
          {loadedNote}
        </p>
      ) : null}
      {loadError ? (
        <p className="studio-footage-error" role="alert" data-testid="studio-prompter-load-error">
          {loadError}
        </p>
      ) : null}

      <p className="studio-prompter-open" data-testid="studio-prompter-open">
        {saved ? (
          <>
            <strong>{saved.title}</strong>
            {dirty ? (
              <span className="studio-prompter-unsaved" data-testid="studio-prompter-unsaved">
                {' '}— changed since it was saved to the project
              </span>
            ) : (
              <span> — saved to the project{saved.updatedAt ? `, ${when(saved.updatedAt)}` : ''}</span>
            )}
          </>
        ) : (
          <span>
            {hasScript
              ? 'Not saved to the project yet — it is only in this browser.'
              : 'No script open.'}
          </span>
        )}
      </p>

      <label className="studio-prompter-field" htmlFor="studioPrompterTitle">
        <span>Title</span>
        <input
          id="studioPrompterTitle"
          type="text"
          value={script.title}
          data-testid="studio-prompter-title"
          onChange={(event) => updateScript({ ...script, title: event.target.value })}
        />
      </label>

      <label className="studio-prompter-field studio-prompter-field--script" htmlFor="studioPrompterScript">
        <span>Script</span>
        <textarea
          id="studioPrompterScript"
          rows={14}
          value={script.text}
          data-testid="studio-prompter-script"
          onChange={(event) => updateScript({ ...script, text: event.target.value })}
        />
      </label>

      {hasScript ? (
        <p className="studio-prompter-note" data-testid="studio-prompter-length">
          {`${words.toLocaleString('en-US')} word${words === 1 ? '' : 's'}, ${readTimeText(seconds)} at ${settings.wpm} words a minute.`}
        </p>
      ) : (
        <p className="studio-footage-empty" data-testid="studio-prompter-empty">
          Nothing to read yet. Paste your script into the box above, or choose a file. Start stays off until there are
          words to read.
        </p>
      )}
      {!kept && script.text ? (
        <p className="studio-footage-error" role="alert" data-testid="studio-prompter-not-kept">
          This browser could not keep a copy of the script (its storage is full or switched off), so it will be gone
          after a reload. Keep the original file.
        </p>
      ) : null}

      <div className="studio-prompter-save" data-testid="studio-prompter-save">
        <button
          type="button"
          className="btn btn-save"
          data-testid="studio-prompter-save-btn"
          disabled={busy || !hasScript || (library.state === 'unavailable' && library.kind === 'not-set-up')}
          onClick={() => save(false)}
        >
          {saved ? 'Save' : 'Save to Project'}
        </button>
        {saved ? (
          <button
            type="button"
            className="btn btn-save"
            data-testid="studio-prompter-save-new"
            disabled={busy || !hasScript}
            onClick={() => save(true)}
          >
            Save as New
          </button>
        ) : null}
      </div>
      {saveNote ? (
        <p className="studio-prompter-note" role="status" data-testid="studio-prompter-save-note">
          {saveNote}
        </p>
      ) : null}
      {saveError ? (
        <p className="studio-footage-error" role="alert" data-testid="studio-prompter-save-error">
          {saveError}
        </p>
      ) : null}

      <section className="studio-prompter-library" data-testid="studio-prompter-library" aria-label="Saved scripts">
        <h3>Saved Scripts</h3>
        {library.state === 'loading' ? (
          <p className="studio-prompter-note" data-testid="studio-prompter-library-loading">Loading the saved scripts…</p>
        ) : null}
        {library.state === 'unavailable' ? (
          <p className="studio-footage-error" role="alert" data-testid="studio-prompter-library-unavailable">
            {library.kind === 'not-set-up'
              ? 'Saving scripts to the project needs a one-time database update that has not been run yet (docs/SQL/teleprompter_scripts_setup.sql). Until it is, the script in the box still works and is kept in this browser only.'
              : `The saved scripts could not be read: ${library.message} The script in the box still works.`}
            {library.kind !== 'not-set-up' ? (
              <>
                {' '}
                <button type="button" className="btn" data-testid="studio-prompter-library-retry" onClick={() => loadLibrary()}>
                  Try Again
                </button>
              </>
            ) : null}
          </p>
        ) : null}
        {library.state === 'ready' && library.scripts.length === 0 ? (
          <p className="studio-footage-empty" data-testid="studio-prompter-library-empty">
            No scripts saved to this project yet. Write or load one above and press Save to Project; it will be here on
            any device you sign in on.
          </p>
        ) : null}
        {library.state === 'ready' && library.scripts.length > 0 ? (
          <ul className="studio-prompter-saved" data-testid="studio-prompter-saved">
            {library.scripts.map((item) => {
              const n = countWords(item.body);
              return (
                <li key={item.id} data-testid="studio-prompter-saved-row" data-script-id={item.id}>
                  <span className="studio-prompter-saved-title">
                    {item.title}
                    {item.id === openId ? ' (open)' : ''}
                  </span>
                  <span className="studio-prompter-note">
                    {`${n.toLocaleString('en-US')} word${n === 1 ? '' : 's'}${item.updatedAt ? `, changed ${when(item.updatedAt)}` : ''}`}
                  </span>
                  <span className="studio-prompter-saved-actions">
                    <button type="button" className="btn" data-testid="studio-prompter-saved-open" onClick={() => openSaved(item)}>
                      Open
                    </button>
                    <button type="button" className="btn" data-testid="studio-prompter-saved-rename" onClick={() => renameSaved(item)}>
                      Rename
                    </button>
                    <button type="button" className="btn" data-testid="studio-prompter-saved-delete" onClick={() => deleteSaved(item)}>
                      Delete
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>

      <div className="studio-footage-filters" data-testid="studio-prompter-settings">
        {NUMBER_FIELDS.map(({ key, label, unit }) => (
          <label className="studio-footage-filter" key={key}>
            <span>{label}</span>
            <span className="studio-prompter-number">
              <input
                type="number"
                min={LIMITS[key].min}
                max={LIMITS[key].max}
                step={LIMITS[key].step}
                value={typed[key] ?? String(settings[key])}
                data-testid={`studio-prompter-set-${key}`}
                onChange={(event) => setTyped({ ...typed, [key]: event.target.value })}
                onBlur={() => commitNumber(key)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commitNumber(key);
                }}
              />
              <span className="studio-prompter-unit">{unit}</span>
            </span>
          </label>
        ))}
        <label className="studio-footage-filter">
          <span>Line Up</span>
          <select
            value={settings.align}
            data-testid="studio-prompter-set-align"
            onChange={(event) => updateSettings({ ...settings, align: event.target.value === 'center' ? 'center' : 'left' })}
          >
            <option value="left">Left</option>
            <option value="center">Centred</option>
          </select>
        </label>
        <label className="studio-footage-filter">
          <span>Countdown</span>
          <select
            value={String(settings.countdownS)}
            data-testid="studio-prompter-set-countdown"
            onChange={(event) => updateSettings({ ...settings, countdownS: Number(event.target.value) })}
          >
            {COUNTDOWNS.map((n) => (
              <option key={n} value={String(n)}>
                {n === 0 ? 'None' : `${n} seconds`}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="studio-prompter-checks">
        <label className="studio-prompter-check">
          <input
            type="checkbox"
            className="standard-form-checkbox"
            checked={settings.mirror}
            data-testid="studio-prompter-set-mirror"
            onChange={(event) => updateSettings({ ...settings, mirror: event.target.checked })}
          />
          <span>Mirror Text</span>
        </label>
        <label className="studio-prompter-check">
          <input
            type="checkbox"
            className="standard-form-checkbox"
            checked={settings.flip}
            data-testid="studio-prompter-set-flip"
            onChange={(event) => updateSettings({ ...settings, flip: event.target.checked })}
          />
          <span>Upside Down</span>
        </label>
        <label className="studio-prompter-check">
          <input
            type="checkbox"
            className="standard-form-checkbox"
            checked={settings.guide}
            data-testid="studio-prompter-set-guide"
            onChange={(event) => updateSettings({ ...settings, guide: event.target.checked })}
          />
          <span>Reading Line</span>
        </label>
        <p className="studio-prompter-note">
          Mirror Text is for a glass teleprompter in front of the lens, where the words are read off a reflection.
          Upside Down is for a rig whose screen lies flat. Neither turns the controls.
        </p>
      </div>

      <div className="studio-prompter-actions">
        <button
          type="button"
          className="btn btn-primary"
          data-testid="studio-prompter-start"
          disabled={!hasScript}
          onClick={() => setOpen(true)}
        >
          Start Prompting
        </button>
        <span className="studio-prompter-note">
          {hasScript
            ? 'Opens the script full-window and waits. Press Space, or tap, when you are in place.'
            : 'Off because there is no script to read.'}
        </span>
      </div>

      <details className="studio-prompter-keys">
        <summary>Keys you can use while reading</summary>
        <dl>
          {SHORTCUTS.map(([keys, what]) => (
            <div key={keys}>
              <dt>{keys}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </details>

      {open ? (
        <TeleprompterStage
          title={script.title}
          text={script.text}
          settings={settings}
          onSettings={updateSettings}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
