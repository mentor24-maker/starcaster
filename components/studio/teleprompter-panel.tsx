import React, { useCallback, useEffect, useRef, useState } from 'react';
import TeleprompterStage from './teleprompter-stage';
import { ACCEPTED_FILES, readScriptFile } from './teleprompter-doc';
import {
  COUNTDOWNS,
  LIMITS,
  cleanSettings,
  countWords,
  loadScript,
  loadSettings,
  readSeconds,
  readTimeText,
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
 * #studioTeleprompterReactRoot by react-entry.js. It talks to no server: the
 * script and the settings live in this browser, so it works the moment it is
 * merged and on any project. Saving scripts to the project, and tying each to
 * the recording made from it, is the next slice (docs/STUDIO.md,
 * "Teleprompter") — the pieces here are split so that slice only replaces
 * where the script is kept:
 *
 *   teleprompter-doc.ts        a file → the words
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

export default function TeleprompterPanel() {
  const [script, setScript] = useState<TeleprompterScript>(() => loadScript());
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
  }, []);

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
    <div className="studio-prompter-panel" data-testid="studio-prompter-panel">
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
