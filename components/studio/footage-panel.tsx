import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MomentsView from './moments-view';
import RoughCutsView from './rough-cuts-view';
import HandEditView, { type Draft } from './hand-edit-view';
import AiControls from './ai-controls';
import PairLines, { type PairView } from './pair-lines';
import SessionScript, { SessionScriptNotice, type ScriptLink } from './session-script';
import { AiCostCell, AiCostList, type AiCosts } from './ai-cost';

/**
 * Assets › Footage — every video file the Studio pipeline has catalogued,
 * grouped by recording session, newest session first (Studio Phase 1 · 8/8).
 *
 * A React island in the frozen vanilla app, mounted into #studioFootageReactRoot
 * by react-entry.js. Read-only: the pipeline on the Mac Mini writes the
 * catalog, this screen only shows it. Data: GET /api/studio/footage.
 *
 * It (re)loads whenever its page is SHOWN, and whenever the project is
 * SWITCHED (the window event `projectContext:session-changed`). The island
 * mounts on DOMContentLoaded, before a project is necessarily chosen, and a
 * project switch neither reloads nor hides the page — so the show-hook alone
 * left the first client's footage on screen under the second's name (review
 * round 1, task 86bbjv68z). A reply that lands after a newer request was sent
 * is dropped, so a slow read for the old project cannot overwrite the new one.
 *
 * EMPTY IS ALWAYS EXPLAINED (CLAUDE.md landmine 17). "No footage yet", "no
 * file matches these filters" and "the read failed" are three different
 * screens, each saying which it is. The same goes for transcripts (Studio
 * Phase 2 · 5 of 6, 86bcdek0e): every file says which of its transcript
 * states it is in, in a sentence, and only a finished one has a button.
 *
 * SEARCH WHAT YOU SAID (6 of 6, 86bcdek0z) sits above the list and searches
 * the transcripts, not the session names. "Nothing matches" always says how
 * many recordings were searched, so it never looks like "nothing transcribed".
 */

const FOOTAGE_PATH = '/api/studio/footage';
const SEARCH_PATH = '/api/studio/search';

/** routes/studio.js MIN_QUERY_CHARS — a shorter query is not sent at all. */
export const MIN_QUERY_CHARS = 2;

type SourceRow = {
  id: string;
  lane: string;
  layerRole: string;
  durationS: number | null;
  width: number | null;
  height: number | null;
  state: string;
  date: string;
  dateSource: 'recorded' | 'session' | 'added' | 'none';
  hasDriveFile: boolean;
  /** The name it had in Drive; '' when not known (lib/studioFootage.js). */
  fileName: string;
  /** Drive's own player for the ORIGINAL; null when there is no Drive file. */
  driveUrl: string | null;
  /** When the catalog took the file; calls made before tracking began are not known. */
  addedAt?: string;
  /** lib/studioFootage.js transcriptStateFor. */
  transcript: TranscriptState;
  /** lib/studioFootage.js cutMarksStateFor (Reel Spinner 1d). */
  cutMarks?: { state: 'done' | 'failed' | 'not_yet' | 'unknown'; reason: string; cutS: number | null };
  /** lib/studioFootage.js pairsViewFor (Reel Spinner 3b). */
  pairs?: PairView[];
};

type TranscriptState = {
  state: 'done' | 'failed' | 'no_audio' | 'plate' | 'not_yet' | 'unknown';
  reason: string;
};

type Segment = { start: number; end: number; text: string };

type Transcript = {
  sourceId: string;
  state: string;
  language: string;
  segments: Segment[];
};

/** lib/videoCutMarksStore.js MARK_KINDS. */
export type CutKind = 'pause' | 'filler' | 'repeat' | 'false_start' | 'retake';

export type CutMark = { start: number; end: number; kind: CutKind; keep_s: number; words?: string; why?: string; line?: string };

export type VerbatimWord = { start: number; end: number; word: string };

/** GET /api/studio/sources/:id/cuts — lib/studioFootage.js cutsViewFor. */
export type Cuts = {
  sourceId: string;
  state: 'done' | 'failed' | 'not_yet';
  reason: string;
  durationS: number | null;
  verbatimWords: VerbatimWord[];
  marks: CutMark[];
  cutS: number;
};

type SessionGroup = {
  id: string;
  title: string;
  recordedAt: string;
  state: string;
  /** The saved teleprompter script it was read from (SC-985); '' = none. */
  scriptId?: string;
  scriptTitle?: string;
  sources: SourceRow[];
};

type Footage = {
  totalSources: number;
  shownSources: number;
  undated: number;
  newestAddedAt: string;
  stateCounts: Record<string, number>;
  lanes: { lane: string; count: number }[];
  sessions: SessionGroup[];
  truncated: boolean;
  readLimit: number;
  /** Why the transcript states could not be read; '' when they were. */
  transcriptsError?: string;
  /** Why the cut-marks states could not be read; '' when they were. */
  cutMarksError?: string;
  /** Why the iPhone/Zoom pairs could not be read; '' when they were. */
  pairsError?: string;
  /** lib/studioRecordingCost.js; null when it could not be read. */
  aiCost?: AiCosts | null;
  aiCostError?: string;
  /** Whether recordings can be tied to scripts, and which to pick from (SC-985). */
  scriptLink?: ScriptLink;
};

type AppShape = {
  api?: (path: string, options?: RequestInit) => Promise<Record<string, any>>;
  getSessionToken?: () => string;
  projectContext?: { getSessionProjectId?: () => string };
  state?: { currentProjectId?: string };
};

function getApp(): AppShape | null {
  return ((window as unknown as { App?: AppShape }).App) || null;
}

/**
 * The same two headers App.api() sends. Thumbnails are images, so they are
 * fetched as blobs rather than JSON through App.api — and a bare <img src>
 * would carry neither the session (a bearer token here, not only a cookie)
 * nor the project, and would answer for whichever project the server
 * remembered instead of the one on screen.
 */
export function requestHeaders(): Record<string, string> {
  const app = getApp();
  const headers: Record<string, string> = {};
  const projectId = typeof app?.projectContext?.getSessionProjectId === 'function'
    ? String(app.projectContext.getSessionProjectId() || '').trim()
    : String(app?.state?.currentProjectId || '').trim();
  if (projectId) headers['X-Project-ID'] = projectId;
  const token = typeof app?.getSessionToken === 'function' ? String(app.getSessionToken() || '').trim() : '';
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

const LANE_LABELS: Record<string, string> = {
  unknown: 'Not known yet',
  iphone: 'iPhone',
  ipad: 'iPad',
  macbook: 'MacBook',
};

function laneLabel(lane: string): string {
  if (LANE_LABELS[lane]) return LANE_LABELS[lane];
  return lane.charAt(0).toUpperCase() + lane.slice(1);
}

function duration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** A segment's start as m:ss (h:mm:ss past an hour) — floored, so 0:59.9 is 0:59. */
export function timestamp(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function shortDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function fullDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
}

/** Which clock a file's date came from, said out loud (lib/studioFootage.js). */
const DATE_SOURCE_NOTE: Record<SourceRow['dateSource'], string> = {
  recorded: '',
  session: 'session date — this file has not been read for its own yet',
  added: 'date added to the catalog — no recording date known yet',
  none: '',
};

/** A picked calendar day as the first/last instant of that day, locally. */
function dayBoundary(day: string, end: boolean): string {
  if (!day) return '';
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return '';
  const at = end ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0);
  return at.toISOString();
}

/** The window event public/js/projectContext.js emits on every project switch. */
export const PROJECT_SWITCH_EVENT = 'projectContext:session-changed';

/**
 * The file's preview, fetched only when its row scrolls into view. Anything
 * short of an image — no Drive file, no preview drawn yet, Drive unreachable —
 * shows the placeholder, never a broken-image icon.
 *
 * `attempt` is the panel's load generation. A preview that has not arrived is
 * asked for again each time it changes, which is what makes Refresh work:
 * docs/STUDIO.md tells the operator a Drive preview takes a few minutes after
 * an upload, so "wait, then Refresh" has to re-ask. Without it the failure was
 * remembered for the life of the row and Refresh sent no request at all. A
 * preview already on screen is kept, not fetched again.
 */
function Thumbnail({ source, attempt }: { source: SourceRow; attempt: number }): React.ReactElement {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const holder = useRef<HTMLDivElement | null>(null);
  const loaded = url !== '';

  // The object URL lives exactly as long as it is the one on screen.
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  useEffect(() => {
    if (!source.hasDriveFile || loaded) return undefined;
    const el = holder.current;
    if (!el) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/studio/sources/${encodeURIComponent(source.id)}/thumbnail`, {
          headers: requestHeaders(),
        });
        const type = res.headers.get('content-type') || '';
        if (!res.ok || !type.startsWith('image/')) throw new Error(String(res.status));
        const blob = await res.blob();
        if (cancelled) return;
        setUrl(URL.createObjectURL(blob));
        setFailed(false);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    if (typeof IntersectionObserver === 'undefined') {
      void load();
      return () => { cancelled = true; };
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        observer.disconnect();
        void load();
      }
    }, { rootMargin: '200px' });
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [source.id, source.hasDriveFile, attempt, loaded]);

  const showPlaceholderText = failed || !source.hasDriveFile;
  return (
    <div className="studio-footage-thumb" ref={holder}>
      {url ? (
        <img src={url} alt="" onError={() => { setUrl(''); setFailed(true); }} />
      ) : (
        <span className="studio-footage-thumb-placeholder" data-testid="studio-thumb-placeholder">
          {showPlaceholderText ? 'No preview yet' : ''}
        </span>
      )}
    </div>
  );
}

/**
 * Opens the original in Drive's player, in a new tab (task 86bcdejzy). The
 * small editing copy sits on the Mac Mini's disk, which the website cannot
 * reach, so Drive is the only place this screen can play a file from. A file
 * with no Drive copy gets plain content, never a link that goes nowhere.
 */
function DriveLink({ source, label, children }: {
  source: SourceRow;
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  if (!source.driveUrl) return <>{children}</>;
  return (
    <a
      className="studio-footage-play"
      href={source.driveUrl}
      target="_blank"
      rel="noopener"
      aria-label={label}
      title={label}
    >
      {children}
    </a>
  );
}

/** The File column: the name, as a link when Drive can play it, or the reason it cannot. */
function FileCell({ source }: { source: SourceRow }): React.ReactElement {
  const name = source.fileName || (source.driveUrl ? 'Open in Drive' : 'Unnamed file');
  if (!source.driveUrl) {
    return (
      <>
        <span className="studio-footage-file-name">{name}</span>
        <span className="studio-footage-file-note"> · not from Drive</span>
      </>
    );
  }
  return (
    <DriveLink source={source} label={`Watch ${source.fileName || 'this file'} in Google Drive (opens a new tab)`}>
      <span className="studio-footage-file-name">{name}</span>
    </DriveLink>
  );
}

/**
 * The sentence a file's transcript state reads as. "Not transcribed yet" never
 * claims a job is running: the queue lives on the Mac Mini, out of the
 * website's sight (lib/studioFootage.js transcriptStateFor).
 */
export function transcriptSentence(t: TranscriptState | undefined): string {
  switch (t?.state) {
    case 'done': return 'Transcribed';
    case 'failed': return `Transcription failed: ${t.reason || 'no reason was recorded'}`;
    case 'no_audio': return 'No transcript: this file has no sound';
    case 'plate': return 'Not transcribed: files from Plates never are';
    case 'not_yet': return 'Not transcribed yet';
    default: return 'Could not read whether this was transcribed';
  }
}

function TranscriptCell({ source, open, onOpen }: {
  source: SourceRow;
  open: boolean;
  onOpen: () => void;
}): React.ReactElement {
  const t = source.transcript;
  if (t?.state === 'done') {
    return (
      <button
        type="button"
        className="btn studio-footage-transcript-open"
        data-testid="studio-transcript-open"
        aria-expanded={open}
        onClick={onOpen}
      >
        {open ? 'Hide transcript' : 'Transcript'}
      </button>
    );
  }
  const sentence = transcriptSentence(t);
  return (
    <span className="studio-footage-transcript-state" title={t?.state === 'failed' ? sentence : undefined}>
      {sentence}
    </span>
  );
}

/** What each kind of cut reads as, on hover and in the summary. */
const CUT_KIND_LABELS: Record<Exclude<CutKind, 'pause'>, string> = {
  filler: 'filler',
  repeat: 'repeated word',
  false_start: 'false start',
  retake: 'retake',
};

/** A span of seconds the way a person says it: "45 s", "3 min 10 s", "1 h 2 min 5 s". */
export function spokenDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h} h ${m} min ${s} s`;
  if (m) return `${m} min ${s} s`;
  return `${s} s`;
}

/** A pause length, to the tenth: "2.4 s". */
function tenths(seconds: number): string {
  return `${(Math.round(seconds * 10) / 10).toFixed(1)} s`;
}

export type MarkedPiece =
  | { type: 'word'; word: string; cut: Exclude<CutKind, 'pause'> | null; why: string }
  | { type: 'pause'; from: number; to: number };

/**
 * How much of a word a mark covers decides whether it is crossed out: at
 * least half of whichever is SHORTER, the word or the mark. Not the word's
 * middle — the recogniser stretches the word before a pause across the
 * silence, and the rules (workers/studio/cutMarks.js trimToSound) end its mark
 * where the sound stopped, so a 0.3 s mark sits inside a 1.2 s word whose
 * middle lies in the pause. Against the shorter of the two, that word is
 * fully covered; a neighbour the mark only grazes by a rounding error is not.
 */
function covers(mark: CutMark, word: VerbatimWord): boolean {
  const overlap = Math.min(mark.end, word.end) - Math.max(mark.start, word.start);
  if (overlap <= 0) return false;
  const shorter = Math.min(mark.end - mark.start, word.end - word.start);
  return shorter <= 0 ? true : overlap >= shorter / 2;
}

/**
 * The word-for-word transcript with the marks laid over it. A filler, repeat
 * or false-start mark crosses out every word it covers (`covers`, above) — a
 * repeat or false start can span several. A pause mark covers silence, not a
 * word, so it becomes its own marker, placed before the first word that
 * starts after the pause begins.
 */
export function markWords(words: VerbatimWord[], marks: CutMark[]): MarkedPiece[] {
  const spans = marks.filter((m) => m.kind !== 'pause');
  const pauses = marks.filter((m) => m.kind === 'pause').sort((a, b) => a.start - b.start);
  const out: MarkedPiece[] = [];
  const pushPause = (pause: CutMark) => out.push({ type: 'pause', from: pause.end - pause.start, to: pause.keep_s || 0 });
  let p = 0;
  for (const w of words) {
    while (p < pauses.length && pauses[p].start < w.start) {
      pushPause(pauses[p]);
      p += 1;
    }
    const mark = spans.find((m) => covers(m, w));
    out.push({
      type: 'word',
      word: w.word,
      cut: mark ? (mark.kind as Exclude<CutKind, 'pause'>) : null,
      why: mark?.why || mark?.line || '',
    });
  }
  for (; p < pauses.length; p += 1) pushPause(pauses[p]);
  return out;
}

function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * "Would cut 3 min 10 s of 31 min 4 s — 142 fillers · 23 repeats · 6 false
 * starts · 41 pauses shortened". A kind with none is left out rather than
 * printed as "0 repeats". The length falls back to the file's own when the
 * marks row did not record one, and is left out when neither knows it.
 */
export function cutSummary(cuts: Pick<Cuts, 'cutS' | 'marks' | 'durationS'>, fileDurationS: number | null): string {
  const of = cuts.durationS ?? fileDurationS;
  const count = (kind: CutKind) => cuts.marks.filter((m) => m.kind === kind).length;
  const parts = [
    count('filler') ? counted(count('filler'), 'filler', 'fillers') : '',
    count('repeat') ? counted(count('repeat'), 'repeat', 'repeats') : '',
    count('false_start') ? counted(count('false_start'), 'false start', 'false starts') : '',
    count('retake') ? counted(count('retake'), 'retake', 'retakes') : '',
    count('pause') ? `${counted(count('pause'), 'pause', 'pauses')} shortened` : '',
  ].filter(Boolean);
  const head = `Would cut ${spokenDuration(cuts.cutS)}${of !== null && Number.isFinite(of) ? ` of ${spokenDuration(of)}` : ''}`;
  return parts.length ? `${head} — ${parts.join(' · ')}` : head;
}

/**
 * The sentence the "With cuts marked" view shows instead of the transcript,
 * or '' when there are marks to show. Each reason has its own sentence
 * (CLAUDE.md landmine 17): "not checked" and "nothing to cut" are opposite
 * answers and must never read the same.
 */
export function cutsSentence(cuts: Pick<Cuts, 'state' | 'reason' | 'marks'>): string {
  if (cuts.state === 'not_yet') return 'Not checked for cuts yet';
  if (cuts.state === 'failed') return `Finding cuts failed: ${cuts.reason || 'no reason was recorded'}`;
  if (!cuts.marks.length) return 'Nothing to cut in this recording';
  return '';
}

function MarkedTranscript({ cuts, fileDurationS }: { cuts: Cuts; fileDurationS: number | null }): React.ReactElement {
  const sentence = cutsSentence(cuts);
  if (sentence) return <p className="studio-footage-empty" data-testid="studio-cuts-empty">{sentence}</p>;
  const pieces = markWords(cuts.verbatimWords, cuts.marks);
  return (
    <>
      <p className="studio-footage-cuts-summary" data-testid="studio-cuts-summary">{cutSummary(cuts, fileDurationS)}</p>
      {cuts.verbatimWords.length ? (
        <div
          className="studio-footage-transcript-lines studio-footage-cuts-words"
          data-testid="studio-cuts-words"
          data-ui-no-sideways="transcript with cuts marked"
        >
          {pieces.map((piece, i) => {
            if (piece.type === 'pause') {
              return (
                <span key={i} className="studio-footage-cut-pause" title="long pause, shortened">
                  {`⏸ ${tenths(piece.from)} → ${tenths(piece.to)}`}
                </span>
              );
            }
            if (!piece.cut) return <span key={i}>{`${piece.word} `}</span>;
            const label = CUT_KIND_LABELS[piece.cut];
            return (
              <span key={i}>
                <del className="studio-footage-cut-word" data-cut-kind={piece.cut} title={piece.why ? `${label}: ${piece.why}` : label}>
                  {piece.word}
                </del>
                {' '}
              </span>
            );
          })}
        </div>
      ) : (
        <p className="studio-footage-empty">The word-for-word transcript was not kept with these cuts, so they cannot be shown against it.</p>
      )}
    </>
  );
}

/**
 * What was said in one file, a line per segment, each starting with its time.
 * An hour is ~1,000 lines, so the list scrolls inside its own box and wraps
 * every line — it never makes the page taller than the screen or wider than it
 * (docs/UI_RULES.md T0).
 */
function TranscriptView({ source, onClose }: { source: SourceRow; onClose: () => void }): React.ReactElement {
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'clean' | 'cuts' | 'moments'>('clean');
  const [cuts, setCuts] = useState<Cuts | null>(null);
  const [cutsError, setCutsError] = useState('');

  // The marks are read the first time "With cuts marked" is chosen, not
  // before: most visits only want to read what was said, and the word-for-word
  // list is several times the size of the clean one.
  useEffect(() => {
    setMode('clean');
    setCuts(null);
    setCutsError('');
  }, [source.id]);

  useEffect(() => {
    if (mode !== 'cuts' || cuts) return undefined;
    let cancelled = false;
    setCutsError('');
    const api = getApp()?.api;
    if (typeof api !== 'function') {
      setCutsError('The admin app is still loading — try again in a moment.');
      return undefined;
    }
    (async () => {
      try {
        const body = await api(`/api/studio/sources/${encodeURIComponent(source.id)}/cuts`);
        if (cancelled) return;
        if (!body?.ok) setCutsError(body?.error?.message || 'The cut marks could not be read.');
        else setCuts(body.data as Cuts);
      } catch (err) {
        if (!cancelled) setCutsError(err instanceof Error ? err.message : 'The cut marks could not be read.');
      }
    })();
    return () => { cancelled = true; };
  }, [mode, cuts, source.id]);

  useEffect(() => {
    let cancelled = false;
    setTranscript(null);
    setError('');
    const api = getApp()?.api;
    if (typeof api !== 'function') {
      setError('The admin app is still loading — try again in a moment.');
      return undefined;
    }
    (async () => {
      try {
        const body = await api(`/api/studio/sources/${encodeURIComponent(source.id)}/transcript`);
        if (cancelled) return;
        if (!body?.ok) setError(body?.error?.message || 'The transcript could not be read.');
        else setTranscript(body.data as Transcript);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'The transcript could not be read.');
      }
    })();
    return () => { cancelled = true; };
  }, [source.id]);

  const name = source.fileName || 'this file';
  return (
    <div className="studio-footage-transcript" role="region" aria-label={`Transcript of ${name}`}>
      <div className="studio-footage-transcript-head">
        <h4>{`Transcript of ${name}`}</h4>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
      <div className="studio-footage-cuts-switch" role="group" aria-label="How to show the transcript">
        {([['clean', 'Clean'], ['cuts', 'With cuts marked'], ['moments', 'Moments']] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={mode === value ? 'btn btn-primary' : 'btn btn-ghost'}
            aria-pressed={mode === value}
            data-testid={`studio-cuts-mode-${value}`}
            onClick={() => setMode(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'cuts' ? (
        <>
          {cutsError ? <p className="studio-footage-error" role="alert">{`Cuts not shown: ${cutsError}`}</p> : null}
          {!cutsError && !cuts ? <p className="studio-footage-empty">Loading the cuts…</p> : null}
          {cuts ? <MarkedTranscript cuts={cuts} fileDurationS={source.durationS} /> : null}
        </>
      ) : null}
      {mode === 'moments' ? <MomentsView sourceId={source.id} /> : null}
      {mode === 'clean' && error ? <p className="studio-footage-error" role="alert">{`Transcript not shown: ${error}`}</p> : null}
      {mode === 'clean' && !error && !transcript ? <p className="studio-footage-empty">Loading the transcript…</p> : null}
      {mode === 'clean' && transcript && !transcript.segments.length ? (
        <p className="studio-footage-empty">This transcript is finished but has no lines in it — nothing was heard as speech.</p>
      ) : null}
      {mode === 'clean' && transcript && transcript.segments.length ? (
        <ol
          className="studio-footage-transcript-lines"
          data-testid="studio-transcript-lines"
          data-ui-no-sideways="transcript lines"
        >
          {transcript.segments.map((segment, i) => (
            <li key={i}>
              <span className="studio-footage-transcript-time">{timestamp(segment.start)}</span>
              <span className="studio-footage-transcript-text">{segment.text}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

type SearchMoment = { start: number; time: string; text: string };

type SearchHit = {
  sourceId: string;
  found: boolean;
  fileName: string;
  driveUrl: string | null;
  sessionTitle: string;
  date: string;
  dateSource: SourceRow['dateSource'];
  matchCount: number;
  moments: SearchMoment[];
};

type SearchAnswer = {
  query: string;
  results: SearchHit[];
  /** Recordings with a finished transcript; null when it could not be counted. */
  transcribedCount: number | null;
  momentsPerFile: number;
  truncated: boolean;
  searchLimit: number;
  countTruncated: boolean;
  countError: string;
};

/** The words in a query, the way lib/videoTranscriptsStore.js searchWords splits them. */
export function queryWords(query: string): string[] {
  return String(query || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Why a query is not sent, or '' when it may be. */
export function queryTooShort(query: string): string {
  const q = query.trim();
  if (q.length >= MIN_QUERY_CHARS) return '';
  return q
    ? `"${q}" is too short to search — type at least ${MIN_QUERY_CHARS} characters.`
    : `Type at least ${MIN_QUERY_CHARS} characters to search what you said.`;
}

/**
 * The sentence for a search with no results. It names the query AND how much
 * was searched (landmine 17), so "you never said it" and "nothing has been
 * transcribed yet" are two different sentences.
 */
export function noMatchSentence(query: string, transcribedCount: number | null, countError = ''): string {
  const q = query.trim();
  if (transcribedCount === null) {
    return `Nothing you said matches "${q}". How many recordings have transcripts could not be read`
      + `${countError ? `: ${countError}` : ''}.`;
  }
  if (transcribedCount === 0) {
    return `Nothing you said matches "${q}" — no recording has been transcribed yet, so there was nothing to search.`;
  }
  return `Nothing you said matches "${q}". Searched ${transcribedCount} transcribed recording${transcribedCount === 1 ? '' : 's'}.`;
}

/** A line with every searched word wrapped in <mark>. */
export function Highlighted({ text, words }: { text: string; words: string[] }): React.ReactElement {
  const wanted = new Set(words);
  const parts = text.split(/([\p{L}\p{N}]+)/u);
  return (
    <>
      {parts.map((part, i) => (wanted.has(part.toLowerCase()) ? <mark key={i}>{part}</mark> : part))}
    </>
  );
}

function SearchResults({ answer }: { answer: SearchAnswer }): React.ReactElement {
  const words = queryWords(answer.query);
  if (!answer.results.length) {
    return (
      <p className="studio-footage-empty" data-testid="studio-search-empty">
        {noMatchSentence(answer.query, answer.transcribedCount, answer.countError)}
      </p>
    );
  }
  const count = answer.results.length;
  return (
    <div className="studio-footage-search-results" data-testid="studio-search-results">
      <p className="studio-footage-summary">
        {`"${answer.query}" was said in ${count}${answer.truncated ? '+' : ''} recording${count === 1 ? '' : 's'}`}
        {answer.transcribedCount !== null ? ` (of ${answer.transcribedCount} transcribed)` : ''}
        {'.'}
        {answer.truncated ? ` Only the newest ${answer.searchLimit} are shown — add a word to narrow it.` : ''}
      </p>
      <ul className="studio-footage-search-list">
        {answer.results.map((hit) => {
          const name = hit.fileName || (hit.found ? 'Unnamed file' : 'A file older than this page read');
          const more = hit.matchCount - hit.moments.length;
          return (
            <li key={hit.sourceId} className="studio-footage-search-hit">
              <div className="studio-footage-search-file">
                {hit.driveUrl ? (
                  <a
                    className="studio-footage-play"
                    href={hit.driveUrl}
                    target="_blank"
                    rel="noopener"
                    title={`Watch ${hit.fileName || 'this file'} in Google Drive (opens a new tab)`}
                  >
                    <span className="studio-footage-file-name">{name}</span>
                  </a>
                ) : (
                  <span className="studio-footage-file-name">{name}</span>
                )}
                <span className="studio-footage-session-meta">
                  {[hit.sessionTitle, shortDate(hit.date)].filter(Boolean).join(' · ')}
                </span>
              </div>
              {hit.moments.length ? (
                <ol className="studio-footage-transcript-lines studio-footage-search-moments" data-ui-no-sideways="search moments">
                  {hit.moments.map((m, i) => (
                    <li key={i}>
                      <span className="studio-footage-transcript-time">{m.time}</span>
                      <span className="studio-footage-transcript-text"><Highlighted text={m.text} words={words} /></span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="studio-footage-file-note">
                  Said in this recording, but no single line holds every word — open its transcript to read it.
                </p>
              )}
              {more > 0 ? (
                <p className="studio-footage-file-note">{`…and ${more} more line${more === 1 ? '' : 's'} in this recording.`}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function stateSummary(counts: Record<string, number>): string {
  const order = ['ready', 'proxied', 'probed', 'downloaded', 'downloading', 'new', 'failed'];
  const keys = Object.keys(counts).sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia === -1 ? order.length : ia) - (ib === -1 ? order.length : ib);
  });
  return keys.map((k) => `${counts[k]} ${k}`).join(' · ');
}

/** The views a Reel Spinner menu link can name. */
export type ReelStep = 'recordings' | 'roughCuts';

/** Listen for clicks on menu links carrying data-reel-step; returns the unsubscribe. */
export function onReelStep(handler: (step: ReelStep) => void): () => void {
  const onClick = (event: Event) => {
    const target = event.target as Element | null;
    const link = target && typeof target.closest === 'function' ? target.closest('[data-reel-step]') : null;
    const step = link?.getAttribute('data-reel-step');
    if (step === 'recordings' || step === 'roughCuts') handler(step);
  };
  document.addEventListener('click', onClick);
  return () => document.removeEventListener('click', onClick);
}

export default function FootagePanel(): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [data, setData] = useState<Footage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lane, setLane] = useState('');
  const [fromDay, setFromDay] = useState('');
  const [toDay, setToDay] = useState('');
  const [search, setSearch] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [openTranscript, setOpenTranscript] = useState('');
  const [openCost, setOpenCost] = useState('');
  const requestSeq = useRef(0);
  const [said, setSaid] = useState('');
  const [answer, setAnswer] = useState<SearchAnswer | null>(null);
  const [searchNote, setSearchNote] = useState('');
  const [searching, setSearching] = useState(false);
  const searchSeq = useRef(0);
  const [screen, setScreen] = useState<'recordings' | 'roughCuts' | 'editor'>('recordings');
  // The Reel Spinner menu names a starting view with data-reel-step on its
  // links (src/layout.html). The menu wins over whichever view was last open;
  // an unsaved Editor draft survives because it lives in editorDraft.
  useEffect(() => onReelStep((step) => setScreen(step)), []);
  // The Editor's unsaved edit, held here so a look at another screen keeps it.
  const editorDraft = useRef<Draft | null>(null);

  const clearSearch = useCallback(() => {
    searchSeq.current += 1;
    setSaid('');
    setAnswer(null);
    setSearchNote('');
    setSearching(false);
  }, []);

  const runSearch = useCallback(async (raw: string) => {
    const tooShort = queryTooShort(raw);
    const seq = ++searchSeq.current;
    if (tooShort) {
      setAnswer(null);
      setSearchNote(tooShort);
      return;
    }
    const api = getApp()?.api;
    if (typeof api !== 'function') {
      setSearchNote('The admin app is still loading — try again in a moment.');
      return;
    }
    setSearching(true);
    setSearchNote('');
    try {
      const body = await api(`${SEARCH_PATH}?q=${encodeURIComponent(raw.trim())}`);
      if (seq !== searchSeq.current) return;
      if (!body?.ok) {
        setAnswer(null);
        setSearchNote(body?.error?.message || 'The search could not be run.');
      } else {
        setAnswer(body.data as SearchAnswer);
      }
    } catch (err) {
      if (seq !== searchSeq.current) return;
      setAnswer(null);
      setSearchNote(err instanceof Error ? err.message : 'The search could not be run.');
    } finally {
      if (seq === searchSeq.current) setSearching(false);
    }
  }, []);

  const load = useCallback(async () => {
    const api = getApp()?.api;
    if (typeof api !== 'function') {
      setError('The admin app is still loading — try again in a moment.');
      return;
    }
    const params = new URLSearchParams();
    if (lane) params.set('lane', lane);
    const from = dayBoundary(fromDay, false);
    const to = dayBoundary(toDay, true);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const query = params.toString();
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const body = await api(`${FOOTAGE_PATH}${query ? `?${query}` : ''}`);
      if (seq !== requestSeq.current) return;
      if (!body?.ok) {
        setError(body?.error?.message || 'The footage list could not be read.');
        setData(null);
      } else {
        setError('');
        setData(body.data as Footage);
        setAttempt((n) => n + 1);
      }
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(err instanceof Error ? err.message : 'The footage list could not be read.');
      setData(null);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [lane, fromDay, toDay]);

  // Load each time the page is shown, and whenever a filter changes while it is.
  useEffect(() => {
    const page = hostRef.current?.closest('.app-page');
    const visible = () => !page || !page.classList.contains('hidden');
    if (visible()) void load();
    if (!page || typeof MutationObserver === 'undefined') return undefined;
    let wasVisible = visible();
    const observer = new MutationObserver(() => {
      const now = visible();
      if (now && !wasVisible) void load();
      wasVisible = now;
    });
    observer.observe(page, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, [load]);

  // A project switch: drop the old client's rows at once, and read the new
  // client's now if the page is on screen (the show-hook covers it otherwise).
  // The device filter names the old client's devices, so it goes too.
  useEffect(() => {
    const onSwitch = () => {
      requestSeq.current += 1;
      setData(null);
      setOpenTranscript('');
      setError('');
      setLoading(false);
      clearSearch();
      if (lane) { setLane(''); return; } // the lane change re-runs load via the show effect
      const page = hostRef.current?.closest('.app-page');
      if (!page || !page.classList.contains('hidden')) void load();
    };
    window.addEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    return () => window.removeEventListener(PROJECT_SWITCH_EVENT, onSwitch);
  }, [load, lane, clearSearch]);

  const sessions = useMemo(() => {
    const all = data?.sessions || [];
    const needle = search.trim().toLowerCase();
    if (!needle) return all;
    return all.filter((s) => s.title.toLowerCase().includes(needle));
  }, [data, search]);

  const filtered = Boolean(lane || fromDay || toDay || search.trim());
  const anyStandInDate = sessions.some((s) => s.sources.some((f) => DATE_SOURCE_NOTE[f.dateSource]));
  const shownFiles = sessions.reduce((n, s) => n + s.sources.length, 0);

  let empty: string = '';
  if (data && !sessions.length) {
    if (!data.totalSources) {
      empty = 'No footage yet. Files appear here once the Studio pipeline has picked them up from '
        + 'the Studio Inbox or Plates folder on Google Drive. See docs/STUDIO.md for how to tell whether it is running.';
    } else {
      const parts: string[] = [];
      if (lane) parts.push(`device "${laneLabel(lane)}"`);
      if (fromDay || toDay) parts.push(`dates ${fromDay || '…'} to ${toDay || '…'}`);
      if (search.trim()) parts.push(`session name containing "${search.trim()}"`);
      empty = `None of the ${data.totalSources} file(s) in the catalog match ${parts.join(', ') || 'these filters'}.`;
      if ((fromDay || toDay) && data.undated) {
        empty += ` ${data.undated} file(s) have no date at all, so a date filter always leaves them out.`;
      }
    }
  }

  const switcher = (
    <div className="studio-footage-screens" role="group" aria-label="Footage screens">
      <button
        type="button"
        className="btn"
        aria-pressed={screen === 'recordings'}
        data-testid="studio-screen-recordings"
        onClick={() => setScreen('recordings')}
      >
        Recordings
      </button>
      <button
        type="button"
        className="btn"
        aria-pressed={screen === 'roughCuts'}
        aria-expanded={screen === 'roughCuts'}
        data-testid="studio-screen-roughcuts"
        // A second press goes back to the recordings, like any open/close
        // control (and how check:screens closes what it opened).
        onClick={() => setScreen((s) => (s === 'roughCuts' ? 'recordings' : 'roughCuts'))}
      >
        Rough cuts
      </button>
      <button
        type="button"
        className="btn"
        aria-pressed={screen === 'editor'}
        aria-expanded={screen === 'editor'}
        data-testid="studio-screen-editor"
        onClick={() => setScreen((s) => (s === 'editor' ? 'recordings' : 'editor'))}
      >
        Editor
      </button>
    </div>
  );

  if (screen === 'roughCuts') {
    return (
      <div ref={hostRef} className="studio-footage-panel">
        {switcher}
        <AiControls />
        <RoughCutsView />
      </div>
    );
  }

  if (screen === 'editor') {
    // No AI here, so none of the AI switches.
    return (
      <div ref={hostRef} className="studio-footage-panel">
        {switcher}
        <HandEditView draftRef={editorDraft} />
      </div>
    );
  }

  return (
    <div ref={hostRef} className="studio-footage-panel">
      {switcher}
      <AiControls />
      <form
        className="studio-footage-search"
        role="search"
        aria-label="Search what you said"
        onSubmit={(e) => { e.preventDefault(); void runSearch(said); }}
      >
        <label className="studio-footage-filter studio-footage-search-field">
          <span>Search What You Said</span>
          <input
            type="search"
            value={said}
            data-testid="studio-search-input"
            placeholder="A word or phrase you said in a recording"
            onChange={(e) => setSaid(e.target.value)}
          />
        </label>
        <div className="studio-footage-filter-actions">
          <button type="submit" className="btn" disabled={searching}>
            {searching ? 'Searching…' : 'Search'}
          </button>
          <button
            type="button"
            className="btn"
            data-testid="studio-search-clear"
            disabled={!said && !answer && !searchNote}
            onClick={clearSearch}
          >
            Clear search
          </button>
        </div>
      </form>

      {searchNote ? <p className="studio-footage-error" role="alert" data-testid="studio-search-note">{searchNote}</p> : null}
      {answer ? <SearchResults answer={answer} /> : null}

      <div className="studio-footage-filters" role="group" aria-label="Filter footage">
        <label className="studio-footage-filter">
          <span>Session</span>
          <input
            type="search"
            value={search}
            placeholder="Search session names"
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label className="studio-footage-filter">
          <span>Device</span>
          <select value={lane} onChange={(e) => setLane(e.target.value)}>
            <option value="">All devices</option>
            {(data?.lanes || []).map((l) => (
              <option key={l.lane} value={l.lane}>{`${laneLabel(l.lane)} (${l.count})`}</option>
            ))}
            {lane && !(data?.lanes || []).some((l) => l.lane === lane) ? (
              <option value={lane}>{laneLabel(lane)}</option>
            ) : null}
          </select>
        </label>
        <label className="studio-footage-filter">
          <span>From</span>
          <input type="date" value={fromDay} max={toDay || undefined} onChange={(e) => setFromDay(e.target.value)} />
        </label>
        <label className="studio-footage-filter">
          <span>To</span>
          <input type="date" value={toDay} min={fromDay || undefined} onChange={(e) => setToDay(e.target.value)} />
        </label>
        <div className="studio-footage-filter-actions">
          <button
            type="button"
            className="btn"
            disabled={!filtered}
            onClick={() => { setLane(''); setFromDay(''); setToDay(''); setSearch(''); }}
          >
            Clear filters
          </button>
          <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error ? <p className="studio-footage-error" role="alert">{error}</p> : null}

      {data ? (
        <p className="studio-footage-summary">
          {filtered
            ? `Showing ${shownFiles} of ${data.totalSources} file(s) in ${sessions.length} session(s).`
            : `${data.totalSources} file(s) in ${sessions.length} session(s).`}
          {/* These two count the WHOLE catalog, not what the filters left, so
              they say so (landmine 17: two counts of one thing say what each counts). */}
          {data.newestAddedAt ? ` Whole catalog: newest file added ${fullDate(data.newestAddedAt)}.` : ''}
          {Object.keys(data.stateCounts).length
            ? ` ${data.newestAddedAt ? 'Stages' : 'Whole catalog stages'}: ${stateSummary(data.stateCounts)}.`
            : ''}
          {data.truncated ? ` Only the newest ${data.readLimit} rows were read, so these counts are a minimum.` : ''}
          {anyStandInDate ? ' A date marked * is not the file\'s own recording date yet — hover it to see which date it is.' : ''}
          {data.transcriptsError ? ` Transcript status could not be read: ${data.transcriptsError}` : ''}
          {data.pairsError ? ` Which recordings were made together could not be read: ${data.pairsError}` : ''}
          {data.aiCostError ? ` What each recording cost in AI could not be read: ${data.aiCostError}` : ''}
          {data.aiCost?.truncated ? ' There are more AI calls than one read takes, so AI costs are a minimum.' : ''}
        </p>
      ) : null}

      {empty ? <p className="studio-footage-empty">{empty}</p> : null}

      <SessionScriptNotice link={data?.scriptLink} />

      {sessions.map((session) => (
        <section key={session.id || 'no-session'} className="studio-footage-session">
          {/* A div, not <header>: the app styles every <header> as its black
              site banner, which swallowed this heading whole (DOCTRINE 5.28). */}
          <div className="studio-footage-session-head">
            <h3>{session.title}</h3>
            <span className="studio-footage-session-meta">
              {session.recordedAt ? shortDate(session.recordedAt) : 'No session date'}
              {` · ${session.sources.length} file(s)`}
              {session.state ? ` · ${session.state}` : ''}
            </span>
          </div>
          {session.state ? (
            <SessionScript
              sessionId={session.id}
              scriptId={session.scriptId || ''}
              scriptTitle={session.scriptTitle || ''}
              link={data?.scriptLink}
              onChanged={() => void load()}
            />
          ) : null}
          <div className="table-wrap studio-footage-table-wrap">
            <table className="studio-footage-table">
              <thead>
                <tr>
                  <th scope="col">Preview</th>
                  <th scope="col">File</th>
                  <th scope="col">Device</th>
                  <th scope="col">Role</th>
                  <th scope="col">Length</th>
                  <th scope="col">Size</th>
                  <th scope="col">Recorded</th>
                  <th scope="col">Stage</th>
                  <th scope="col">Transcript</th>
                  <th scope="col">AI Cost</th>
                </tr>
              </thead>
              <tbody>
                {session.sources.map((source) => {
                  const note = DATE_SOURCE_NOTE[source.dateSource];
                  return (
                    <tr key={source.id}>
                      <td className="studio-footage-thumb-cell">
                        <DriveLink
                          source={source}
                          label={`Watch ${source.fileName || 'this file'} in Google Drive (opens a new tab)`}
                        >
                          <Thumbnail source={source} attempt={attempt} />
                        </DriveLink>
                      </td>
                      <td className="studio-footage-file-cell">
                        <FileCell source={source} />
                        <PairLines
                          pairs={source.pairs}
                          sourceId={source.id}
                          thisName={source.fileName}
                          onChanged={() => void load()}
                        />
                      </td>
                      <td>{laneLabel(source.lane)}</td>
                      <td>{source.layerRole}</td>
                      <td>{duration(source.durationS)}</td>
                      <td>{source.width && source.height ? `${source.width}×${source.height}` : '—'}</td>
                      <td title={[fullDate(source.date), note].filter(Boolean).join(' — ') || undefined}>
                        {shortDate(source.date) || '—'}
                        {note ? <span className="studio-footage-date-note"> *</span> : null}
                      </td>
                      <td>{source.state}</td>
                      <td className="studio-footage-transcript-cell">
                        <TranscriptCell
                          source={source}
                          open={openTranscript === source.id}
                          onOpen={() => setOpenTranscript((id) => (id === source.id ? '' : source.id))}
                        />
                      </td>
                      <td className="studio-footage-cost-cell">
                        <AiCostCell
                          costs={data?.aiCost}
                          sourceId={source.id}
                          addedAt={source.addedAt}
                          open={openCost === source.id}
                          onOpen={() => setOpenCost((id) => (id === source.id ? '' : source.id))}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {session.sources.filter((f) => f.id === openTranscript && f.transcript?.state === 'done').map((f) => (
            <TranscriptView key={f.id} source={f} onClose={() => setOpenTranscript('')} />
          ))}
          {session.sources.filter((f) => f.id === openCost && data?.aiCost?.bySource[f.id.toLowerCase()]).map((f) => (
            <AiCostList
              key={f.id}
              costs={data?.aiCost as AiCosts}
              sourceId={f.id}
              addedAt={f.addedAt}
              fileName={f.fileName}
              onClose={() => setOpenCost('')}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
