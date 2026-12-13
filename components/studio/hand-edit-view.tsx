import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useReloadOnShow } from './use-reload-on-show';
import { requestHeaders } from './footage-panel';

/**
 * Assets › Footage › Editor (video editor 2 of 6, SC-974).
 *
 * Dane builds an edit by hand: recordings from this project's catalog as
 * clips, each with an in and an out time, in the order he puts them. Save
 * writes the list of decisions through slice 1's API
 * (routes/studioHandEdits.js), then READS IT BACK and shows what the database
 * holds. Preview and Export ask the Mac Mini to render the SAVED list
 * (workers/studio/handEditRenderPass.js) and show where that has got to. The
 * browser cannot play the Mini's editing copies, so the helps for picking a
 * time are the transcript and Drive's player.
 *
 * The format is docs/STUDIO.md's, checked by lib/handEditList.js on the
 * server. A title card is its own item on the timeline; text laid over a clip
 * belongs to that clip, timed from the clip's start (SC-976). Whether words fit
 * on screen is judged by the Mini when it draws them.
 *
 * An unsaved edit survives a look at the Recordings list: the panel holds the
 * draft in `draftRef`, tagged with its project.
 */

export const HAND_EDITS_PATH = '/api/studio/hand-edits';
const MUSIC_PATH = `${HAND_EDITS_PATH}/music`;
const BACKDROPS_PATH = `${HAND_EDITS_PATH}/backdrops`;
/** lib/handEditList.js DEFAULT_STRENGTH. */
const DEFAULT_STRENGTH = 0.7;
const FOOTAGE_PATH = '/api/studio/footage';
/** The same event footage-panel.tsx listens for (PROJECT_SWITCH_EVENT there). */
const PROJECT_SWITCH = 'projectContext:session-changed';
/** lib/handEditList.js SLACK: rounding allowed past a recording's length. */
const SLACK = 0.001;
/** lib/handEditList.js MAX_TEXT and MAX_CARD_SECONDS. */
const MAX_TEXT = 500;
const MAX_CARD_SECONDS = 600;
const POSITIONS = ['top', 'middle', 'bottom'];

type Overlay = { text: string; start_s: number; end_s: number; position: string };

type GreenScreen = { backdrop_id: string; strength?: number };

/** The crop choice for one clip or b-roll stretch. A saved crop no preset matches stays selectable as "Custom crop". */
function CropSelect({ crop, subject, source, onPick, onApplyAll }: { crop: Crop | undefined; subject: string; source?: Recording; onPick: (crop: Crop | undefined) => void; onApplyAll?: () => void }) {
  const choice = cropChoice(crop);
  const [adjusting, setAdjusting] = useState(false);
  const note = enlargementNote(crop, source?.width ?? null, source?.height ?? null);
  return (
    <>
    <label className="studio-footage-filter">
      <span>Crop</span>
      <select
        value={choice}
        aria-label={`Crop of ${subject}`}
        data-testid="studio-handedit-crop"
        onChange={(e) => onPick(CROP_PRESETS.find((p) => p.id === e.target.value)?.crop || undefined)}
      >
        {choice === 'custom' ? <option value="custom">Custom crop (kept as saved)</option> : null}
        {CROP_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </label>
    {onApplyAll ? (
      <button type="button" className="btn" aria-label={`Use the crop of ${subject} on every piece from this recording`} data-testid="studio-handedit-crop-all" onClick={onApplyAll}>
        Use this crop on every piece from this recording
      </button>
    ) : null}
    <button type="button" className="btn" aria-label={`Adjust the crop of ${subject}`} data-testid="studio-handedit-crop-adjust" disabled={!source} onClick={() => setAdjusting(!adjusting)}>
      Adjust crop
    </button>
    {note ? <span className="studio-footage-note" role="note" data-testid="studio-handedit-crop-note">{note}</span> : null}
    {adjusting && source ? (
      <CropEditor
        source={source}
        crop={crop}
        onSave={(next) => { onPick(next); setAdjusting(false); }}
        onClose={() => setAdjusting(false)}
      />
    ) : null}
    </>
  );
}

/** The finished video's picture (workers/studio/handEditRender.js CARD_PICTURE). */
const OUT_W = 1920;
const OUT_H = 1080;
const MIN_SIDE = 0.05;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * How many times a crop is blown up when fitted into the finished video:
 * 1 = every shown pixel was recorded, above 1 = softer. null when the
 * recording's size is not known (never a guess).
 */
export function enlargementFactor(crop: Crop | undefined, width: number | null, height: number | null): number | null {
  if (!(Number(width) > 0) || !(Number(height) > 0)) return null;
  const w = (crop ? crop.w : 1) * Number(width);
  const h = (crop ? crop.h : 1) * Number(height);
  return Math.min(OUT_W / w, OUT_H / h);
}

/** The plain sentence under a crop, or '' when there is nothing to say. */
export function enlargementNote(crop: Crop | undefined, width: number | null, height: number | null): string {
  const factor = enlargementFactor(crop, width, height);
  if (factor === null) return crop ? 'The size of this recording is not known, so whether this crop looks softer cannot be checked.' : '';
  if (factor < 1.05) return '';
  return `Enlarged ${factor.toFixed(1)}x past what was recorded: this will look softer.`;
}

/** A box drawn in pixels over a picture of the given pixel size, as a saved crop. */
export function boxToCrop(box: { left: number; top: number; width: number; height: number }, view: { width: number; height: number }): Crop {
  const x = clamp(box.left / view.width, 0, 1 - MIN_SIDE);
  const y = clamp(box.top / view.height, 0, 1 - MIN_SIDE);
  const w = clamp(box.width / view.width, MIN_SIDE, 1 - x);
  const h = clamp(box.height / view.height, MIN_SIDE, 1 - y);
  return { x: round4(x), y: round4(y), w: round4(w), h: round4(h) };
}

/** Slides the box by fractions of the picture, keeping it inside. */
export function moveCrop(crop: Crop, dx: number, dy: number): Crop {
  return { ...crop, x: round4(clamp(crop.x + dx, 0, 1 - crop.w)), y: round4(clamp(crop.y + dy, 0, 1 - crop.h)) };
}

/**
 * Drags the bottom-right corner by fractions of the picture. `aspect` is the
 * picture's width over height; with `lock` the box keeps the finished video's
 * 16:9 shape in pixels.
 */
export function resizeCrop(crop: Crop, dx: number, dy: number, aspect: number, lock: boolean): Crop {
  let w = clamp(crop.w + dx, MIN_SIDE, 1 - crop.x);
  let h = clamp(crop.h + dy, MIN_SIDE, 1 - crop.y);
  if (lock) {
    h = (w * aspect * 9) / 16;
    if (h > 1 - crop.y) { h = 1 - crop.y; w = (h * 16) / (9 * aspect); }
    if (h < MIN_SIDE) { h = MIN_SIDE; w = (h * 16) / (9 * aspect); }
  }
  return { ...crop, w: round4(Math.min(w, 1 - crop.x)), h: round4(Math.min(h, 1 - crop.y)) };
}

/** A still of the recording with the kept area as a box to move and resize. */
function CropEditor({ source, crop, onSave, onClose }: { source: Recording; crop: Crop | undefined; onSave: (crop: Crop | undefined) => void; onClose: () => void }) {
  const [box, setBox] = useState<Crop>(crop || { x: 0, y: 0, w: 1, h: 1 });
  const [lock, setLock] = useState(true);
  const [still, setStill] = useState<'loading' | 'ok' | 'none' | 'failed'>(source.hasDriveFile === false ? 'none' : 'loading');
  const [stillUrl, setStillUrl] = useState('');
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ mode: 'move' | 'size'; x: number; y: number; start: Crop } | null>(null);
  const aspect = source.width && source.height ? source.width / source.height : natural ? natural.w / natural.h : 16 / 9;

  // The still is fetched with the session and project headers (a bare <img src>
  // sends neither, so the server answers for whichever project it remembered).
  useEffect(() => {
    if (source.hasDriveFile === false) return undefined;
    let cancelled = false;
    let made = '';
    setStill('loading');
    setFailure('');
    setStillUrl('');
    setNatural(null);
    (async () => {
      try {
        const res = await fetch(`/api/studio/sources/${encodeURIComponent(source.id)}/thumbnail`, { headers: requestHeaders() });
        const type = res.headers.get('content-type') || '';
        if (!res.ok || !type.startsWith('image/')) {
          let why = `the server answered ${res.status}`;
          try {
            const body = await res.json();
            const msg = body?.error?.message;
            if (msg) why = `${msg} (${res.status})`;
          } catch { /* not JSON: keep the status */ }
          throw new Error(why);
        }
        const blob = await res.blob();
        if (cancelled) return;
        made = URL.createObjectURL(blob);
        setStillUrl(made);
      } catch (err) {
        if (cancelled) return;
        setFailure(err instanceof Error ? err.message : 'the request did not go through');
        setStill('failed');
      }
    })();
    return () => { cancelled = true; if (made) URL.revokeObjectURL(made); };
  }, [source.id, source.hasDriveFile, attempt]);

  const begin = (mode: 'move' | 'size') => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    drag.current = { mode, x: e.clientX, y: e.clientY, start: box };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const dragTo = (e: React.PointerEvent) => {
    const d = drag.current;
    const rect = stage.current?.getBoundingClientRect();
    if (!d || !rect || !rect.width || !rect.height) return;
    const dx = (e.clientX - d.x) / rect.width;
    const dy = (e.clientY - d.y) / rect.height;
    setBox(d.mode === 'move' ? moveCrop(d.start, dx, dy) : resizeCrop(d.start, dx, dy, aspect, lock));
  };
  const note = enlargementNote(box, source.width ?? null, source.height ?? null);

  return (
    <div className="studio-handedit-crop-editor" data-testid="studio-handedit-crop-editor">
      {still === 'none' ? (
        <p data-testid="studio-handedit-crop-nostill">This recording has no picture to draw on (it is not from Drive). Pick one of the crops in the list instead.</p>
      ) : still === 'failed' ? (
        <div data-testid="studio-handedit-crop-failed">
          <p>The still of this recording could not be loaded: {failure}. Pick one of the crops in the list instead, or try again.</p>
          <button type="button" className="btn" data-testid="studio-handedit-crop-retry" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      ) : (
        <div
          ref={stage}
          style={{ position: 'relative', maxWidth: 480, overflow: 'hidden', touchAction: 'none', userSelect: 'none' }}
          onPointerMove={dragTo}
          onPointerUp={() => { drag.current = null; }}
          onPointerCancel={() => { drag.current = null; }}
          onLostPointerCapture={() => { drag.current = null; }}
        >
          {stillUrl ? <img
            src={stillUrl}
            alt={`A still of ${source.name}`}
            style={{ display: 'block', width: '100%' }}
            draggable={false}
            onLoad={(e) => { setStill('ok'); setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight }); }}
            onError={() => { setFailure('the picture came back unreadable'); setStill('failed'); }}
          /> : null}
          {still === 'ok' ? (
            <div
              data-testid="studio-handedit-crop-box"
              onPointerDown={begin('move')}
              style={{
                position: 'absolute', left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%`,
                outline: '2px solid #fff', boxShadow: '0 0 0 9999px rgba(0,0,0,0.55)', cursor: 'move', boxSizing: 'border-box',
              }}
            >
              <div
                data-testid="studio-handedit-crop-handle"
                onPointerDown={begin('size')}
                style={{ position: 'absolute', right: 0, bottom: 0, width: 14, height: 14, background: '#fff', border: '1px solid #000', cursor: 'nwse-resize' }}
              />
            </div>
          ) : null}
        </div>
      )}
      {still === 'ok' ? (
        <label className="studio-footage-filter">
          <input type="checkbox" checked={lock} data-testid="studio-handedit-crop-lock" onChange={(e) => setLock(e.target.checked)} />
          <span>Keep the Finished Video's 16:9 Shape</span>
        </label>
      ) : null}
      {still === 'ok' && note ? <span className="studio-footage-note" role="note" data-testid="studio-handedit-crop-editor-note">{note}</span> : null}
      {still === 'loading' ? <span className="studio-footage-note">Loading the still…</span> : null}
      {still === 'ok' ? (
        <button type="button" className="btn" data-testid="studio-handedit-crop-save" onClick={() => onSave(box.w >= 1 && box.h >= 1 ? undefined : box)}>Use this crop</button>
      ) : null}
      <button type="button" className="btn" data-testid="studio-handedit-crop-close" onClick={onClose}>Close</button>
    </div>
  );
}

export type Backdrop = { id: string; title: string; kind: string };

/** Which part of a recording's picture to show, as fractions (0 to 1) of that picture (SC-992). */
export type Crop = { x: number; y: number; w: number; h: number };

/** The crops on offer. They are fractions, so each fits any recording of the same shape. */
export const CROP_PRESETS: { id: string; label: string; crop: Crop | null }[] = [
  { id: 'whole', label: 'Whole picture', crop: null },
  { id: 'speaker', label: 'Closer on the speaker', crop: { x: 0.257, y: 0.25, w: 0.583, h: 0.583 } },
  { id: 'page', label: 'Browser page only', crop: { x: 0, y: 0.138, w: 0.993, h: 0.789 } },
];

type CropTarget = { source_id: string; crop?: Crop; broll?: { source_id: string; crop?: Crop }[]; type?: string };

/**
 * Puts one crop on every clip and every b-roll stretch cut from one recording
 * (SC-993) and counts what it touched. `different` is how many of those already
 * carried another crop, so the message can say what it overwrote.
 */
export function applyCropToRecording<T extends { type: string }>(items: T[], sourceId: string, crop: Crop | undefined): { items: T[]; clips: number; cutaways: number; different: number } {
  let clips = 0;
  let cutaways = 0;
  let different = 0;
  const put = <P extends { crop?: Crop }>(piece: P): P => {
    const had = piece.crop;
    if (had && !(crop && sameCrop(had, crop))) different += 1;
    const { crop: _drop, ...rest } = piece;
    return (crop ? { ...rest, crop: { ...crop } } : rest) as P;
  };
  const next = items.map((raw) => {
    if (raw.type !== 'clip') return raw;
    let item = raw as unknown as CropTarget;
    if (item.source_id === sourceId) { clips += 1; item = put(item); }
    if (item.broll?.some((b) => b.source_id === sourceId)) {
      item = { ...item, broll: item.broll.map((b) => { if (b.source_id !== sourceId) return b; cutaways += 1; return put(b); }) };
    }
    return item as unknown as T;
  });
  return { items: next, clips, cutaways, different };
}

const sameCrop = (a: Crop, b: Crop) => (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(a[k] - b[k]) < 1e-9);

/** The preset id a saved crop is, 'whole' for none, 'custom' for one no preset matches. */
export function cropChoice(crop: Crop | undefined): string {
  if (!crop) return 'whole';
  return CROP_PRESETS.find((p) => p.crop && sameCrop(p.crop, crop))?.id || 'custom';
}

type Broll = { source_id: string; in_s: number; start_s: number; end_s: number; crop?: Crop; label?: string };

export type EditItem =
  | { type: 'clip'; source_id: string; in_s: number; out_s: number; overlays?: Overlay[]; broll?: Broll[]; green_screen?: GreenScreen; crop?: Crop }
  | { type: 'title_card'; text: string; seconds: number }
  | { type: 'music'; track_id: string };

export type Track = { id: string; title: string; artist: string; mood: string; lengthS: number };

export type HandEdit = {
  id: string;
  name: string;
  formatVersion: number;
  items: EditItem[];
  updatedAt: string;
};

export type Recording = {
  id: string;
  name: string;
  session: string;
  durationS: number | null;
  driveUrl: string | null;
  /** The recording's pixel size, null when the catalog does not know it. */
  width?: number | null;
  height?: number | null;
  /** False when there is no Drive file, so no still to draw on. */
  hasDriveFile?: boolean;
};

type DraftOverlay = { key: number; text: string; startText: string; endText: string; position: string };

/** `suggested`: the label box holds a name the Mac Mini proposed from the picture (SC-996), not one Dane typed. */
type DraftBroll = { key: number; source_id: string; inText: string; startText: string; endText: string; crop?: Crop; label?: string; suggested?: boolean };

/** Proposed names, `{ "<recording id>@<second>": "words" }`, as the list sends them. */
export type LabelSuggestions = Record<string, string>;

/**
 * The key a cutaway's proposal is kept under: its recording and the whole
 * second at the middle of what it plays. The same rule as stretchSecond in
 * lib/brollLabels.js, which is what the Mac Mini keys the proposal by.
 */
export function stretchKeyOf(piece: { source_id: string; in_s: number; start_s: number; end_s: number }): string {
  const at = Math.max(0, Math.round(Number(piece.in_s) + (Number(piece.end_s) - Number(piece.start_s)) / 2));
  return `${piece.source_id}@${at}`;
}

type DraftItem =
  | { key: number; type: 'clip'; source_id: string; inText: string; outText: string; overlays?: DraftOverlay[]; broll?: DraftBroll[]; green?: GreenScreen; crop?: Crop }
  | { key: number; type: 'title_card'; text: string; secondsText: string };

export type Draft = {
  /** Which edit on screen this is; a save's reply only touches the one that sent it. */
  serial: number;
  projectId: string;
  /** '' until the first save. */
  id: string;
  name: string;
  items: DraftItem[];
  /** The shelf track under the whole edit, or '' for none. Saved as a `music` entry in the list. */
  music: string;
  dirty: boolean;
};

type Api = (path: string, options?: RequestInit) => Promise<Record<string, any>>;

type AppShape = {
  api?: Api;
  projectContext?: { getSessionProjectId?: () => string };
  state?: { currentProjectId?: string };
};

function getApp(): AppShape | null {
  return ((window as unknown as { App?: AppShape }).App) || null;
}

function currentProject(): string {
  const app = getApp();
  return String(app?.projectContext?.getSessionProjectId?.() || app?.state?.currentProjectId || '').trim();
}

/** The answer's data, or the server's own sentence thrown (App.api throws on a refusal too). */
async function call<T>(path: string, options?: RequestInit): Promise<T> {
  const api = getApp()?.api;
  if (typeof api !== 'function') throw new Error('The admin app is still loading — try again in a moment.');
  const body = await api(path, options);
  if (!body?.ok) throw new Error(body?.error?.message || 'The server did not answer.');
  return body.data as T;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Seconds as m:ss (h:mm:ss past an hour), keeping any fraction down to a thousandth. */
export function formatTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rest = ms % 1000;
  const pad = (n: number) => String(n).padStart(2, '0');
  const fraction = rest ? `.${String(rest).padStart(3, '0').replace(/0+$/, '')}` : '';
  return `${h ? `${h}:${pad(m)}` : m}:${pad(s)}${fraction}`;
}

/** "1:05", "1:02:05.4" or plain seconds ("65") → seconds; null when it is none of those. */
export function parseTime(text: string): number | null {
  const value = String(text || '').trim();
  if (/^\d+(\.\d+)?$/.test(value)) return Math.round(Number(value) * 1000) / 1000;
  const match = value.match(/^(?:(\d+):)?(\d+):([0-5]?\d(?:\.\d+)?)$/);
  if (!match) return null;
  const [, h, m, s] = match;
  if (h !== undefined && Number(m) > 59) return null;
  return (Number(h || 0) * 3600000 + Number(m) * 60000 + Math.round(Number(s) * 1000)) / 1000;
}

/** Why this clip cannot be saved, as a sentence naming it; '' when it can. */
export function clipProblem(
  item: { inText: string; outText: string },
  label: string,
  durationS: number | null,
): string {
  const from = parseTime(item.inText);
  const to = parseTime(item.outText);
  for (const [which, text, value] of [['in', item.inText, from], ['out', item.outText, to]] as const) {
    if (value === null) return `${label}: the ${which} time "${text}" is not a time — type minutes:seconds, like 1:05.`;
  }
  if ((from as number) >= (to as number)) {
    return `${label}: its in point ${formatTime(from as number)} must be before its out point ${formatTime(to as number)}.`;
  }
  if (durationS !== null && (to as number) > durationS + SLACK) {
    return `${label}: its out point ${formatTime(to as number)} is past the end of the recording (${formatTime(durationS)}).`;
  }
  return '';
}

/** Why this title card cannot be saved; '' when it can. */
export function cardProblem(item: { text: string; secondsText: string }, label: string): string {
  if (!item.text.trim()) return `${label}: type the words for the card.`;
  const seconds = parseTime(item.secondsText);
  if (seconds === null || seconds <= 0 || seconds > MAX_CARD_SECONDS) {
    return `${label}: its length "${item.secondsText}" must be seconds, more than 0 and at most ${MAX_CARD_SECONDS}.`;
  }
  return '';
}

/** Why this text over a clip cannot be saved; '' when it can. `clipSeconds` is how long the clip plays. */
export function overlayProblem(
  overlay: { text: string; startText: string; endText: string },
  label: string,
  clipSeconds: number,
): string {
  if (!overlay.text.trim()) return `${label}: type the words, or remove it.`;
  const from = parseTime(overlay.startText);
  const to = parseTime(overlay.endText);
  if (from === null || to === null) return `${label}: its start and end must be times, like 0:02.`;
  if (from >= to) return `${label}: it must start before it ends.`;
  if (to > clipSeconds + SLACK) {
    return `${label}: it ends at ${formatTime(to)}, after the clip does (it plays for ${formatTime(clipSeconds)}).`;
  }
  return '';
}

/** The first thing wrong with an item, as a sentence naming it; '' when nothing is. */
function itemProblem(item: DraftItem, label: string, durationS: number | null, durationOf: (id: string) => number | null = () => null): string {
  if (item.type === 'title_card') return cardProblem(item, label);
  const clip = clipProblem(item, label, durationS);
  if (clip) return clip;
  const seconds = (parseTime(item.outText) as number) - (parseTime(item.inText) as number);
  return (item.overlays || [])
    .map((overlay, i) => overlayProblem(overlay, `${label}, text ${i + 1}`, seconds))
    .concat((item.broll || []).map((piece, i) => {
      const own = brollProblem(piece, `${label}, b-roll ${i + 1}`, seconds, durationOf(piece.source_id));
      if (own) return own;
      const [from, to] = [parseTime(piece.startText) as number, parseTime(piece.endText) as number];
      const clash = (item.broll || []).findIndex((o, k) => k < i && from < (parseTime(o.endText) as number) && (parseTime(o.startText) as number) < to);
      return clash >= 0 ? `${label}, b-roll ${i + 1}: it overlaps b-roll ${clash + 1}.` : '';
    }))
    .find(Boolean) || '';
}

/**
 * Why this b-roll cannot be saved; '' when it can. `clipSeconds` is how long
 * its clip plays, `brollDurationS` how long the b-roll's own recording is.
 */
export const MAX_LABEL = 80;

export function brollProblem(
  piece: { inText: string; startText: string; endText: string; label?: string },
  label: string,
  clipSeconds: number,
  brollDurationS: number | null,
): string {
  const inAt = parseTime(piece.inText);
  const from = parseTime(piece.startText);
  const to = parseTime(piece.endText);
  if (inAt === null || from === null || to === null) return `${label}: its in point, start and end must be times, like 0:02.`;
  if (piece.label && piece.label.trim().length > MAX_LABEL) {
    return `${label}: its label is ${piece.label.trim().length} characters; the most it can be is ${MAX_LABEL}.`;
  }
  if (from >= to) return `${label}: it must start before it ends.`;
  if (to > clipSeconds + SLACK) {
    return `${label}: it ends at ${formatTime(to)}, after the clip does (it plays for ${formatTime(clipSeconds)}).`;
  }
  if (brollDurationS !== null && inAt + (to - from) > brollDurationS + SLACK) {
    return `${label}: it would play to ${formatTime(inAt + (to - from))} of its recording, which is only ${formatTime(brollDurationS)} long.`;
  }
  return '';
}

let nextKey = 1;

function toDraftItem(item: Exclude<EditItem, { type: 'music' }>, suggestions: LabelSuggestions = {}): DraftItem {
  const key = nextKey++;
  if (item.type === 'title_card') return { key, type: 'title_card', text: item.text, secondsText: String(item.seconds) };
  return {
    key,
    type: 'clip',
    source_id: item.source_id,
    inText: formatTime(item.in_s),
    outText: formatTime(item.out_s),
    ...(item.overlays ? {
      overlays: item.overlays.map((o) => ({
        key: nextKey++, text: o.text, startText: formatTime(o.start_s), endText: formatTime(o.end_s), position: o.position,
      })),
    } : {}),
    ...(item.crop ? { crop: { ...item.crop } } : {}),
    ...(item.green_screen ? { green: { ...item.green_screen } } : {}),
    ...(item.broll ? {
      broll: item.broll.map((b) => ({
        key: nextKey++, source_id: b.source_id, inText: formatTime(b.in_s), startText: formatTime(b.start_s), endText: formatTime(b.end_s),
        ...(b.crop ? { crop: { ...b.crop } } : {}),
        ...(b.label ? { label: b.label } : (() => {
          // Dane's own label always wins; a proposal fills only an empty box.
          const proposed = (suggestions[stretchKeyOf(b)] || '').trim();
          return proposed ? { label: proposed, suggested: true } : {};
        })()),
      })),
    } : {}),
  };
}

export type CutawayAt = { key: number; n: number; atS: number | null; label: string; name: string };

/**
 * Every cutaway in the edit, numbered through the whole edit (1, 2, 3 ...) and
 * placed on the FINISHED video's clock: the length of every clip and title card
 * before it, plus the second of its own clip it is shown from. `atS` is null
 * when something before it has a time that cannot be read, because a guess
 * would send Dane to the wrong moment. `name` is the label, or "Cutaway N".
 */
export function cutawayPlan(items: DraftItem[]): CutawayAt[] {
  const plan: CutawayAt[] = [];
  let offset: number | null = 0;
  for (const item of items) {
    if (item.type === 'title_card') {
      const seconds = parseTime(item.secondsText);
      offset = offset === null || seconds === null ? null : offset + seconds;
      continue;
    }
    for (const piece of item.broll || []) {
      const shown = parseTime(piece.startText);
      const n = plan.length + 1;
      const label = (piece.label || '').trim();
      plan.push({ key: piece.key, n, atS: offset === null || shown === null ? null : offset + shown, label, name: label || `Cutaway ${n}` });
    }
    const from = parseTime(item.inText);
    const to = parseTime(item.outText);
    offset = offset === null || from === null || to === null || to < from ? null : offset + (to - from);
  }
  return plan;
}

/** What is sent. Call only when every item is free of problems. */
function toEditItem(item: DraftItem): Exclude<EditItem, { type: 'music' }> {
  if (item.type === 'title_card') return { type: 'title_card', text: item.text, seconds: parseTime(item.secondsText) as number };
  return {
    type: 'clip',
    source_id: item.source_id,
    in_s: parseTime(item.inText) as number,
    out_s: parseTime(item.outText) as number,
    ...(item.overlays?.length ? {
      overlays: item.overlays.map((o) => ({
        text: o.text, start_s: parseTime(o.startText) as number, end_s: parseTime(o.endText) as number, position: o.position,
      })),
    } : {}),
    ...(item.crop ? { crop: item.crop } : {}),
    ...(item.green ? { green_screen: item.green } : {}),
    ...(item.broll?.length ? {
      broll: item.broll.map((b) => ({
        source_id: b.source_id, in_s: parseTime(b.inText) as number, start_s: parseTime(b.startText) as number, end_s: parseTime(b.endText) as number,
        ...(b.crop ? { crop: b.crop } : {}),
        ...(b.label?.trim() ? { label: b.label.trim() } : {}),
      })),
    } : {}),
  };
}

/** What is sent: the timeline, then the music entry when a track is picked. */
const listOf = (items: DraftItem[], music: string): EditItem[] => [
  ...items.map(toEditItem),
  ...(music ? [{ type: 'music' as const, track_id: music }] : []),
];

const container = (el: HTMLElement | null): HTMLElement | Document | null => el || (typeof document !== 'undefined' ? document : null);

const lengthOf = (item: EditItem) => (item.type === 'clip' ? item.out_s - item.in_s : item.type === 'title_card' ? item.seconds : 0);
const totalOf = (items: EditItem[]) => items.reduce((sum, item) => sum + lengthOf(item), 0);
/** Clips and title cards only: the music entry is not a place on the timeline. */
const timelineCount = (list: EditItem[]) => list.filter((x) => x.type !== 'music').length;
const musicNote = (list: EditItem[]) => (list.some((x) => x.type === 'music') ? ' with music' : '');
const countOf = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function savedWhen(iso: string): string {
  const d = new Date(iso);
  return iso && !Number.isNaN(d.getTime()) ? d.toLocaleString() : '';
}

type FootageData = {
  sessions: {
    title: string;
    sources: { id: string; fileName: string; durationS: number | null; driveUrl: string | null; width?: number | null; height?: number | null; hasDriveFile?: boolean }[];
  }[];
  truncated: boolean;
  readLimit: number;
};

type Segment = { start: number; end: number; text: string };

function ClipTranscript({ sourceId }: { sourceId: string }): React.ReactElement {
  const [segments, setSegments] = useState<Segment[] | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    let cancelled = false;
    call<{ state: string; reason: string; segments: Segment[] }>(
      `/api/studio/sources/${encodeURIComponent(sourceId)}/transcript`,
    ).then((data) => {
      if (cancelled) return;
      const lines = data.segments || [];
      setSegments(lines);
      if (!lines.length) {
        setNote(data.state === 'done'
          ? 'This transcript has no lines in it — nothing was heard as speech.'
          : `No transcript: ${data.reason || data.state}`);
      }
    }).catch((err) => { if (!cancelled) setNote(`No transcript to show: ${messageOf(err)}`); });
    return () => { cancelled = true; };
  }, [sourceId]);

  if (note) return <p className="studio-handedit-note">{note}</p>;
  if (!segments) return <p className="studio-handedit-note">Loading the transcript…</p>;
  return (
    <ol className="studio-footage-transcript-lines" data-ui-no-sideways="clip transcript">
      {segments.map((segment, i) => (
        <li key={i}>
          <span className="studio-footage-transcript-time">{formatTime(Math.floor(segment.start))}</span>
          <span className="studio-footage-transcript-text">{segment.text}</span>
        </li>
      ))}
    </ol>
  );
}

export type Render = {
  status: 'requested' | 'rendering' | 'ready' | 'failed';
  requestedAt: string;
  link: string;
  message: string;
  outOfDate?: boolean;
  /** Where the Export's trip to YouTube has got to (SC-1000). Absent on an older answer. */
  youtube?: YoutubeState;
};
export type YoutubeState = {
  status: 'none' | 'requested' | 'uploading' | 'on_youtube' | 'failed';
  title: string;
  description: string;
  tags: string[];
  videoId: string;
  message: string;
};
/** YouTube's own limit on a video title. */
export const YOUTUBE_TITLE_LIMIT = 100;
type Renders = { preview: Render | null; export: Render | null };

/** How often a render that is on its way is looked at again. */
export const RENDER_POLL_MS = 10000;

const RENDER_KINDS = [
  { kind: 'preview', button: 'Preview', ready: 'Preview ready', link: 'Watch the preview in Drive' },
  { kind: 'export', button: 'Export', ready: 'Exported', link: 'Open the MP4 in Drive' },
] as const;

const onItsWay = (render: Render | null) => render?.status === 'requested' || render?.status === 'rendering';
const youtubeOnItsWay = (render: Render | null) => render?.youtube?.status === 'requested' || render?.youtube?.status === 'uploading';

function youtubeLine(youtube: YoutubeState): string {
  if (youtube.status === 'requested') return 'Waiting for the Mac Mini.';
  if (youtube.status === 'uploading') return 'Uploading to YouTube.';
  if (youtube.status === 'on_youtube') return 'On YouTube (private).';
  if (youtube.status === 'failed') return `Not uploaded to YouTube: ${youtube.message || 'no reason was given'}`;
  return '';
}

/**
 * The Send to YouTube (private) form under a ready Export. What goes up is what he typed here, so once
 * it is on YouTube the boxes are read-only.
 */
function YoutubeSend({ editId, youtube, musicTitle, onAsked }: {
  editId: string; youtube: YoutubeState; musicTitle: string; onAsked: () => void;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [titleError, setTitleError] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const onYoutube = youtube.status === 'on_youtube';
  const busy = sending || youtube.status === 'requested' || youtube.status === 'uploading';
  const shown = onYoutube || busy;
  const form = shown
    ? { title: youtube.title || title, description: youtube.status === 'none' || youtube.status === 'failed' ? description : youtube.description, tags: youtube.status === 'none' || youtube.status === 'failed' ? tags : youtube.tags.join(', ') }
    : { title, description, tags };

  const send = async () => {
    const cleaned = title.trim();
    if (!cleaned) { setTitleError('Give the video a title.'); return; }
    if (cleaned.length > YOUTUBE_TITLE_LIMIT) { setTitleError(`The title is ${cleaned.length} characters; YouTube allows ${YOUTUBE_TITLE_LIMIT}.`); return; }
    setTitleError('');
    setSending(true);
    setError('');
    try {
      await call(`${HAND_EDITS_PATH}/${editId}/youtube`, {
        method: 'POST',
        body: JSON.stringify({ title: cleaned, description, tags: tags.split(',').map((t) => t.trim()).filter(Boolean) }),
      });
      onAsked();
    } catch (err) {
      setError(`The Mac Mini was not asked to send it to YouTube: ${messageOf(err)}`);
    } finally {
      setSending(false);
    }
  };

  const line = youtubeLine(youtube);
  return (
    <div className="studio-handedit-youtube" data-testid="studio-handedit-youtube">
      <div className="studio-handedit-bar">
        <button
          type="button"
          className="btn"
          data-testid="studio-handedit-youtube-open"
          disabled={busy || onYoutube}
          onClick={() => setOpen(true)}
        >
          Send to YouTube (private)
        </button>
        {line ? (
          <span
            className={youtube.status === 'failed' ? 'studio-footage-error' : 'studio-handedit-note'}
            data-testid="studio-handedit-youtube-status"
          >
            {line}
          </span>
        ) : null}
        {onYoutube && youtube.videoId ? (
          <a href={`https://studio.youtube.com/video/${encodeURIComponent(youtube.videoId)}/edit`} target="_blank" rel="noopener">
            Open in YouTube Studio
          </a>
        ) : null}
      </div>
      {open || shown ? (
        <div className="studio-handedit-youtube-form">
          <label className="studio-footage-filter">
            <span>Title</span>
            <input
              type="text"
              value={form.title}
              readOnly={shown}
              aria-label="YouTube title"
              data-testid="studio-handedit-youtube-title"
              onChange={(e) => { setTitle(e.target.value); setTitleError(''); }}
            />
          </label>
          {titleError ? <p className="studio-footage-error" role="alert" data-testid="studio-handedit-youtube-title-error">{titleError}</p> : null}
          <label className="studio-footage-filter">
            <span>Description</span>
            <textarea
              rows={4}
              value={form.description}
              readOnly={shown}
              aria-label="YouTube description"
              data-testid="studio-handedit-youtube-description"
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <p className="studio-handedit-note">
            {musicTitle
              ? `The credit for the music "${musicTitle}" is added at the end of the description automatically.`
              : 'If the edit has music, its credit is added at the end of the description automatically.'}
          </p>
          <label className="studio-footage-filter">
            <span>Tags</span>
            <input
              type="text"
              value={form.tags}
              readOnly={shown}
              placeholder="comma, separated"
              aria-label="YouTube tags"
              data-testid="studio-handedit-youtube-tags"
              onChange={(e) => setTags(e.target.value)}
            />
          </label>
          {!shown ? (
            <button type="button" className="btn" data-testid="studio-handedit-youtube-send" onClick={() => void send()}>
              Send (private)
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? <p className="studio-footage-error" role="alert">{error}</p> : null}
    </div>
  );
}

function renderLine(render: Render, ready: string): string {
  if (render.status === 'requested') return render.message || 'Waiting for the Mac Mini.';
  if (render.status === 'rendering') return 'The Mac Mini is rendering it.';
  if (render.status === 'failed') return `Failed: ${render.message || 'no reason was given'}`;
  return `${ready}.`;
}

/**
 * Preview and Export for one saved edit. `savedAt` changes with every save, so
 * "out of date" is read again after one.
 */
function RenderControls({ editId, unsaved, savedAt, musicTitle }: { editId: string; unsaved: boolean; savedAt: string; musicTitle: string }): React.ReactElement {
  const [renders, setRenders] = useState<Renders | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    call<Renders>(`${HAND_EDITS_PATH}/${editId}/renders`).then((data) => {
      if (cancelled) return;
      setRenders({ preview: data?.preview || null, export: data?.export || null });
      setError('');
    }).catch((err) => { if (!cancelled) setError(`Preview and export could not be read: ${messageOf(err)}`); });
    return () => { cancelled = true; };
  }, [editId, savedAt, tick]);

  const waiting = Boolean(renders && (onItsWay(renders.preview) || onItsWay(renders.export) || youtubeOnItsWay(renders.export)));
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = window.setInterval(() => setTick((n) => n + 1), RENDER_POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const ask = async (kind: string) => {
    setAsking(true);
    setError('');
    try {
      await call(`${HAND_EDITS_PATH}/${editId}/renders`, { method: 'POST', body: JSON.stringify({ kind }) });
      setTick((n) => n + 1);
    } catch (err) {
      setError(`The Mac Mini was not asked: ${messageOf(err)}`);
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="studio-handedit-renders" data-testid="studio-handedit-renders">
      {RENDER_KINDS.map(({ kind, button, ready, link }) => {
        const render = renders?.[kind] || null;
        return (
          <div className="studio-handedit-bar" key={kind}>
            <button
              type="button"
              className="btn"
              data-testid={`studio-handedit-${kind}`}
              disabled={unsaved || asking || !renders || onItsWay(render)}
              onClick={() => void ask(kind)}
            >
              {button}
            </button>
            {render ? (
              <span
                className={render.status === 'failed' ? 'studio-footage-error' : 'studio-handedit-note'}
                data-testid={`studio-handedit-${kind}-status`}
              >
                {renderLine(render, ready)}
                {render.outOfDate ? ' Out of date: the edit has changed since this was made.' : ''}
              </span>
            ) : null}
            {render?.status === 'ready' && render.link ? (
              <a href={render.link} target="_blank" rel="noopener">{link}</a>
            ) : null}
            {kind === 'export' && render?.status === 'ready' && !render.outOfDate && render.youtube ? (
              <YoutubeSend editId={editId} youtube={render.youtube} musicTitle={musicTitle} onAsked={() => setTick((n) => n + 1)} />
            ) : null}
          </div>
        );
      })}
      {unsaved ? <p className="studio-handedit-note">Save the edit to preview or export it.</p> : null}
      {error ? <p className="studio-footage-error" role="alert">{error}</p> : null}
    </div>
  );
}

export default function HandEditView({ draftRef }: {
  draftRef: React.MutableRefObject<Draft | null>;
}): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [edits, setEdits] = useState<HandEdit[] | null>(null);
  const [editsTruncated, setEditsTruncated] = useState(false);
  const [suggestions, setSuggestions] = useState<LabelSuggestions>({});
  const [listError, setListError] = useState('');
  const [recordings, setRecordings] = useState<Recording[] | null>(null);
  const [recordingsNote, setRecordingsNote] = useState('');
  const [recordingsError, setRecordingsError] = useState('');
  const [draft, setDraftState] = useState<Draft | null>(() => (
    draftRef.current && draftRef.current.projectId === currentProject() ? draftRef.current : null
  ));
  const [readBack, setReadBack] = useState<HandEdit | null>(null);
  const [refusal, setRefusal] = useState('');
  const [appliedNote, setAppliedNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState('');
  const [pick, setPick] = useState('');
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [tracksError, setTracksError] = useState('');
  const [backdrops, setBackdrops] = useState<Backdrop[] | null>(null);
  const [backdropsError, setBackdropsError] = useState('');
  const [openTranscript, setOpenTranscript] = useState(0);
  const [highlightKey, setHighlightKey] = useState(0);
  const loadSeq = useRef(0);
  /** Moves on every change of draft, so a late reply never overwrites newer typing. */
  const draftVersion = useRef(0);

  const setDraft = useCallback((next: Draft | null) => {
    draftVersion.current += 1;
    draftRef.current = next;
    setDraftState(next);
  }, [draftRef]);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const [list, footage] = await Promise.allSettled([
      call<{ edits: HandEdit[]; truncated: boolean; labelSuggestions?: LabelSuggestions }>(HAND_EDITS_PATH),
      call<FootageData>(FOOTAGE_PATH),
    ]);
    if (seq !== loadSeq.current) return;
    if (list.status === 'fulfilled') {
      setEdits(list.value.edits);
      setEditsTruncated(Boolean(list.value.truncated));
      setSuggestions(list.value.labelSuggestions || {});
      setListError('');
    } else {
      setEdits(null);
      setListError(`The saved edits could not be read: ${messageOf(list.reason)}`);
    }
    if (footage.status === 'fulfilled') {
      setRecordings(footage.value.sessions.flatMap((session) => session.sources.map((source) => ({
        id: source.id,
        name: source.fileName || 'Unnamed file',
        session: session.title,
        durationS: source.durationS,
        driveUrl: source.driveUrl,
        width: source.width ?? null,
        height: source.height ?? null,
        hasDriveFile: source.hasDriveFile,
      }))));
      setRecordingsNote(footage.value.truncated
        ? `Only the newest ${footage.value.readLimit} rows of the catalog were read, so an older recording may be missing here.`
        : '');
      setRecordingsError('');
    } else {
      setRecordings(null);
      setRecordingsError(`The recordings could not be read: ${messageOf(footage.reason)}`);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let live = true;
    call<{ tracks: Track[] }>(MUSIC_PATH)
      .then((r) => { if (live) { setTracks(r.tracks); setTracksError(''); } })
      .catch((err) => { if (live) setTracksError(`The music shelf could not be read: ${messageOf(err)}`); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    call<{ backdrops: Backdrop[] }>(BACKDROPS_PATH)
      .then((r) => { if (live) { setBackdrops(r.backdrops); setBackdropsError(''); } })
      .catch((err) => { if (live) setBackdropsError(`The backdrop shelf could not be read: ${messageOf(err)}`); });
    return () => { live = false; };
  }, []);
  useReloadOnShow(hostRef, load);

  useEffect(() => {
    const onSwitch = () => {
      loadSeq.current += 1;
      setDraft(null);
      setEdits(null);
      setRecordings(null);
      setReadBack(null);
      setRefusal('');
      setFilter('');
      setPick('');
      setSaving(false);
      void load();
    };
    window.addEventListener(PROJECT_SWITCH, onSwitch);
    return () => window.removeEventListener(PROJECT_SWITCH, onSwitch);
  }, [load, setDraft]);

  const byId = new Map((recordings || []).map((r) => [r.id, r]));
  const nameOf = (sourceId: string) => {
    const found = byId.get(sourceId);
    if (found) return found.name;
    return recordings ? 'a recording not in this list' : 'recording';
  };

  const mayLeave = () => !draft?.dirty
    || window.confirm('This edit has changes that are not saved. Leave it and lose them?');

  const show = (next: Draft | null) => {
    setDraft(next);
    setHighlightKey(0);
    setReadBack(null);
    setRefusal('');
    setOpenTranscript(0);
  };

  const draftFrom = (edit: HandEdit): Draft => ({
    serial: nextKey++, projectId: currentProject(), id: edit.id, name: edit.name,
    items: edit.items.filter((x): x is Exclude<EditItem, { type: 'music' }> => x.type !== 'music').map((x) => toDraftItem(x, suggestions)),
    music: (edit.items.find((x) => x.type === 'music') as { track_id: string } | undefined)?.track_id || '',
    dirty: false,
  });

  const change = (patch: Partial<Draft>) => {
    if (!draft) return;
    setDraft({ ...draft, ...patch, dirty: true });
    setReadBack(null);
    setRefusal('');
    setAppliedNote('');
  };

  const applyCropToAll = (sourceId: string, crop: Crop | undefined) => {
    const r = applyCropToRecording(items, sourceId, crop);
    change({ items: r.items });
    const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
    setAppliedNote(`Applied to ${n(r.clips, 'clip')} and ${n(r.cutaways, 'cutaway')} from ${nameOf(sourceId)}`
      + (r.different ? `; ${r.different} had a different crop before.` : '; none had a different crop before.'));
  };

  const items = draft?.items || [];
  const setItem = (key: number, patch: { inText?: string; outText?: string; overlays?: DraftOverlay[]; broll?: DraftBroll[]; green?: GreenScreen | undefined; crop?: Crop | undefined }) => change({
    items: items.map((item) => (item.key === key && item.type === 'clip' ? { ...item, ...patch } : item)),
  });
  const setCard = (key: number, patch: { text?: string; secondsText?: string }) => change({
    items: items.map((item) => (item.key === key && item.type === 'title_card' ? { ...item, ...patch } : item)),
  });
  const move = (index: number, by: number) => {
    const next = [...items];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    change({ items: next });
  };

  const labelOf = (item: DraftItem, index: number) => (item.type === 'clip'
    ? `Clip ${index + 1} (${nameOf(item.source_id)})`
    : `Title card ${index + 1}`);
  const problems = items.map((item, i) => itemProblem(
    item, labelOf(item, i), item.type === 'clip' ? byId.get(item.source_id)?.durationS ?? null : null,
    (id) => byId.get(id)?.durationS ?? null,
  ));
  const cutaways = cutawayPlan(items);
  const cutawayOf = (key: number) => cutaways.find((c) => c.key === key);
  const jumpTo = (key: number) => {
    setHighlightKey(key);
    const row = container(hostRef.current)?.querySelector<HTMLElement>(`[data-cutaway-key="${key}"]`);
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  const sound = items.filter((_, i) => !problems[i]).map(toEditItem);
  const unsound = problems.filter(Boolean).length;

  const needle = filter.trim().toLowerCase();
  const matching = (recordings || []).filter((r) => !needle || r.session.toLowerCase().includes(needle));
  const addable = matching.filter((r) => r.durationS !== null && r.durationS > 0);
  const chosen = addable.find((r) => r.id === pick) || addable[0];
  // B-roll is picked from EVERY recording with a known length, never the search-narrowed list:
  // a dropdown built from the search would show a different recording than the draft holds.
  const brollable = (recordings || []).filter((r) => r.durationS !== null && r.durationS > 0);
  const sessionNames = [...new Set(matching.map((r) => r.session))];

  const addClip = () => {
    if (!chosen || chosen.durationS === null) return;
    change({
      items: [...items, {
        key: nextKey++,
        type: 'clip',
        source_id: chosen.id,
        inText: formatTime(0),
        // Rounded DOWN, so a whole-recording clip never ends after the recording.
        outText: formatTime(Math.floor(chosen.durationS * 1000) / 1000),
      }],
    });
  };

  const addCard = () => change({
    items: [...items, { key: nextKey++, type: 'title_card', text: '', secondsText: '3' }],
  });

  const addText = (item: DraftItem & { type: 'clip' }) => {
    const seconds = (parseTime(item.outText) ?? 0) - (parseTime(item.inText) ?? 0);
    setItem(item.key, {
      overlays: [...(item.overlays || []), {
        key: nextKey++,
        text: '',
        startText: formatTime(0),
        endText: formatTime(seconds > 0 ? Math.min(3, Math.floor(seconds * 1000) / 1000) : 3),
        position: 'bottom',
      }],
    });
  };

  const addBroll = (item: DraftItem & { type: 'clip' }) => {
    const seconds = (parseTime(item.outText) ?? 0) - (parseTime(item.inText) ?? 0);
    const other = brollable.find((r) => r.id !== item.source_id) || brollable[0];
    if (!other) return;
    setItem(item.key, {
      broll: [...(item.broll || []), {
        key: nextKey++,
        source_id: other.id,
        inText: formatTime(0),
        startText: formatTime(0),
        endText: formatTime(seconds > 0 ? Math.min(5, Math.floor(seconds * 1000) / 1000) : 5),
      }],
    });
  };

  const save = async () => {
    if (!draft) return;
    setReadBack(null);
    const problem = !draft.name.trim() ? 'Give the edit a name.'
      : !items.length ? 'Add at least one clip or title card.'
        : problems.find(Boolean) || '';
    if (problem) {
      setRefusal(`Not saved. ${problem}`);
      return;
    }
    setRefusal('');
    setSaving(true);
    const sent = draftVersion.current;
    const projectId = draft.projectId;
    let id = draft.id;
    try {
      const written = await call<HandEdit>(id ? `${HAND_EDITS_PATH}/${id}` : HAND_EDITS_PATH, {
        method: 'POST',
        body: JSON.stringify({ name: draft.name.trim(), items: listOf(items, draft.music) }),
      });
      id = written.id;
      if (currentProject() !== projectId) return;
      // From here on it is an existing edit, so a second Save never makes a copy.
      if (draftRef.current && draftRef.current.serial === draft.serial) {
        const untouched = draftVersion.current === sent;
        draftRef.current = { ...draftRef.current, id };
        setDraftState(draftRef.current);
        try {
          const saved = await call<HandEdit>(`${HAND_EDITS_PATH}/${id}`);
          if (currentProject() !== projectId) return;
          if (untouched && draftVersion.current === sent) {
            setDraft({ ...draftFrom(saved), serial: draft.serial });
            setReadBack(saved);
          }
        } catch (err) {
          setRefusal(`Saved, but reading it back failed: ${messageOf(err)}`);
        }
      }
      void load();
    } catch (err) {
      if (currentProject() === projectId) setRefusal(`Not saved. ${messageOf(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={hostRef} className="studio-handedit">
      <div className="studio-handedit-bar">
        <button
          type="button"
          className="btn btn-primary"
          data-testid="studio-handedit-new"
          onClick={() => {
            if (!mayLeave()) return;
            const today = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
            show({ serial: nextKey++, projectId: currentProject(), id: '', name: `Edit ${today}`, items: [], music: '', dirty: false });
          }}
        >
          New edit
        </button>
        <button type="button" className="btn" onClick={() => void load()}>Refresh</button>
      </div>

      {listError ? <p className="studio-footage-error" role="alert">{listError}</p> : null}
      {!edits && !listError ? <p className="studio-footage-empty">Loading the saved edits…</p> : null}
      {edits && !edits.length ? (
        <p className="studio-footage-empty" data-testid="studio-handedit-empty">No hand-made edits yet in this project.</p>
      ) : null}
      {edits && edits.length ? (
        <ul className="studio-handedit-list">
          {edits.map((edit) => {
            const open = draft?.id === edit.id;
            return (
              <li key={edit.id}>
                <span className="studio-handedit-title">{edit.name}</span>
                <span className="studio-footage-session-meta">
                  {`${countOf(timelineCount(edit.items), 'item')}${musicNote(edit.items)} · ${formatTime(totalOf(edit.items))}`}
                  {savedWhen(edit.updatedAt) ? ` · saved ${savedWhen(edit.updatedAt)}` : ''}
                </span>
                <button
                  type="button"
                  className="btn"
                  data-testid="studio-handedit-open"
                  aria-expanded={open}
                  onClick={() => { if (mayLeave()) show(open ? null : draftFrom(edit)); }}
                >
                  {open ? 'Close' : 'Open'}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {editsTruncated ? <p className="studio-handedit-note">Only the most recently saved edits are listed.</p> : null}

      {draft ? (
        <section className="studio-handedit-editor" aria-label="Edit" data-testid="studio-handedit-editor">
          <label className="studio-footage-filter studio-handedit-name">
            <span>Name</span>
            <input value={draft.name} data-testid="studio-handedit-name" onChange={(e) => change({ name: e.target.value })} />
          </label>

          {cutaways.length ? (
            <details className="studio-handedit-cutaways" open data-testid="studio-handedit-cutaways">
              <summary>{`Cutaways (${cutaways.length})`}</summary>
              <ol>
                {cutaways.map((c) => (
                  <li key={c.key}>
                    <button type="button" className="btn" data-testid="studio-handedit-cutaway-link" onClick={() => jumpTo(c.key)}>
                      {`${c.n}. ${c.atS === null ? 'time not known' : `at ${formatTime(c.atS)}`} · ${c.name}`}
                    </button>
                  </li>
                ))}
              </ol>
            </details>
          ) : null}

          {!items.length ? (
            <p className="studio-footage-empty">Nothing on the timeline yet. Pick a recording below and press Add clip, or press Add title card.</p>
          ) : (
            <ol className="studio-handedit-timeline">
              {items.map((item, i) => {
                const label = labelOf(item, i);
                const recording = item.type === 'clip' ? byId.get(item.source_id) : undefined;
                const from = item.type === 'clip' ? parseTime(item.inText) : null;
                const to = item.type === 'clip' ? parseTime(item.outText) : null;
                return (
                  <li key={item.key} className="studio-handedit-clip" data-testid="studio-handedit-clip">
                    <div className="studio-handedit-clip-head">
                      <span className="studio-handedit-title">
                        {item.type === 'clip' ? `${i + 1}. ${nameOf(item.source_id)}` : `${i + 1}. Title card`}
                      </span>
                      <span className="studio-footage-session-meta">
                        {recording ? `${recording.session} · recording ${recording.durationS === null ? 'length not known' : formatTime(recording.durationS)}` : null}
                      </span>
                    </div>
                    <div className="studio-handedit-controls">
                      {item.type === 'clip' ? (
                        <>
                          <label className="studio-footage-filter studio-handedit-time">
                            <span>In</span>
                            <input
                              value={item.inText}
                              aria-label={`In time of clip ${i + 1}`}
                              data-testid="studio-handedit-in"
                              onChange={(e) => setItem(item.key, { inText: e.target.value })}
                            />
                          </label>
                          <label className="studio-footage-filter studio-handedit-time">
                            <span>Out</span>
                            <input
                              value={item.outText}
                              aria-label={`Out time of clip ${i + 1}`}
                              data-testid="studio-handedit-out"
                              onChange={(e) => setItem(item.key, { outText: e.target.value })}
                            />
                          </label>
                          <span className="studio-handedit-length">
                            {!problems[i] && from !== null && to !== null ? `Runs ${formatTime(to - from)}` : ''}
                          </span>
                          <button
                            type="button"
                            className="btn"
                            data-testid="studio-handedit-transcript"
                            aria-expanded={openTranscript === item.key}
                            onClick={() => setOpenTranscript((k) => (k === item.key ? 0 : item.key))}
                          >
                            {openTranscript === item.key ? 'Hide transcript' : 'Transcript'}
                          </button>
                          {recording?.driveUrl ? (
                            <a href={recording.driveUrl} target="_blank" rel="noopener">Watch in Drive</a>
                          ) : null}
                          <button type="button" className="btn" data-testid="studio-handedit-add-text" onClick={() => addText(item)}>
                            Add text
                          </button>
                          <label className="studio-footage-filter studio-handedit-green">
                            <input
                              type="checkbox"
                              checked={Boolean(item.green)}
                              aria-label={`Green screen for item ${i + 1}`}
                              data-testid="studio-handedit-green"
                              disabled={!item.green && !(backdrops || []).length}
                              onChange={(e) => setItem(item.key, { green: e.target.checked ? { backdrop_id: (backdrops || [])[0]?.id || '', strength: DEFAULT_STRENGTH } : undefined })}
                            />
                            <span>Green Screen</span>
                          </label>
                          {item.green ? (
                            <>
                              <label className="studio-footage-filter">
                                <span>Backdrop</span>
                                <select
                                  value={item.green.backdrop_id}
                                  aria-label={`Backdrop for item ${i + 1}`}
                                  data-testid="studio-handedit-backdrop"
                                  onChange={(e) => setItem(item.key, { green: { ...item.green!, backdrop_id: e.target.value } })}
                                >
                                  {(backdrops || []).some((b) => b.id === item.green!.backdrop_id) ? null : (
                                    <option value={item.green.backdrop_id}>{`Unknown backdrop "${item.green.backdrop_id}" (not on the backdrop shelf)`}</option>
                                  )}
                                  {(backdrops || []).map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
                                </select>
                              </label>
                              <label className="studio-footage-filter">
                                <span>Strength</span>
                                <input
                                  type="range"
                                  min={0}
                                  max={1}
                                  step={0.05}
                                  value={item.green.strength ?? DEFAULT_STRENGTH}
                                  aria-label={`Green screen strength for item ${i + 1}`}
                                  data-testid="studio-handedit-strength"
                                  onChange={(e) => setItem(item.key, { green: { ...item.green!, strength: Number(e.target.value) } })}
                                />
                              </label>
                            </>
                          ) : null}
                          <CropSelect crop={item.crop} subject={`clip ${i + 1}`} source={recordings?.find((r) => r.id === item.source_id)} onPick={(crop) => setItem(item.key, { crop })} onApplyAll={() => applyCropToAll(item.source_id, item.crop)} />
                          <button type="button" className="btn" data-testid="studio-handedit-add-broll" disabled={!brollable.length} onClick={() => addBroll(item)}>
                            Add b-roll
                          </button>
                        </>
                      ) : (
                        <>
                          <label className="studio-footage-filter studio-handedit-words">
                            <span>Words</span>
                            <input
                              value={item.text}
                              maxLength={MAX_TEXT}
                              aria-label={`Words of title card ${i + 1}`}
                              data-testid="studio-handedit-card-text"
                              onChange={(e) => setCard(item.key, { text: e.target.value })}
                            />
                          </label>
                          <label className="studio-footage-filter studio-handedit-time">
                            <span>Seconds</span>
                            <input
                              value={item.secondsText}
                              aria-label={`Seconds of title card ${i + 1}`}
                              data-testid="studio-handedit-card-seconds"
                              onChange={(e) => setCard(item.key, { secondsText: e.target.value })}
                            />
                          </label>
                        </>
                      )}
                      <div className="studio-handedit-order">
                        <button type="button" className="btn" aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                          Up
                        </button>
                        <button type="button" className="btn" aria-label={`Move ${label} down`} disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                          Down
                        </button>
                        <button type="button" className="btn" aria-label={`Remove ${label}`} onClick={() => change({ items: items.filter((x) => x.key !== item.key) })}>
                          Remove
                        </button>
                      </div>
                    </div>
                    {item.type === 'clip' && item.overlays?.length ? (
                      <ul className="studio-handedit-overlays">
                        {item.overlays.map((overlay, j) => {
                          const of = `text ${j + 1} of clip ${i + 1}`;
                          const setOverlay = (patch: Partial<DraftOverlay>) => setItem(item.key, {
                            overlays: item.overlays!.map((o) => (o.key === overlay.key ? { ...o, ...patch } : o)),
                          });
                          return (
                            <li key={overlay.key} className="studio-handedit-controls" data-testid="studio-handedit-overlay">
                              <label className="studio-footage-filter studio-handedit-words">
                                <span>Text</span>
                                <input value={overlay.text} maxLength={MAX_TEXT} aria-label={`Words of ${of}`} data-testid="studio-handedit-overlay-text" onChange={(e) => setOverlay({ text: e.target.value })} />
                              </label>
                              <label className="studio-footage-filter studio-handedit-time">
                                <span>From</span>
                                <input value={overlay.startText} aria-label={`Start time of ${of}`} data-testid="studio-handedit-overlay-start" onChange={(e) => setOverlay({ startText: e.target.value })} />
                              </label>
                              <label className="studio-footage-filter studio-handedit-time">
                                <span>To</span>
                                <input value={overlay.endText} aria-label={`End time of ${of}`} data-testid="studio-handedit-overlay-end" onChange={(e) => setOverlay({ endText: e.target.value })} />
                              </label>
                              <label className="studio-footage-filter studio-handedit-time">
                                <span>Position</span>
                                <select value={overlay.position} aria-label={`Position of ${of}`} data-testid="studio-handedit-overlay-position" onChange={(e) => setOverlay({ position: e.target.value })}>
                                  {POSITIONS.map((position) => <option key={position} value={position}>{position}</option>)}
                                </select>
                              </label>
                              <button type="button" className="btn" aria-label={`Remove ${of}`} onClick={() => setItem(item.key, { overlays: item.overlays!.filter((o) => o.key !== overlay.key) })}>
                                Remove text
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                    {item.type === 'clip' && item.broll?.length ? (
                      <ul className="studio-handedit-overlays">
                        {item.broll.map((piece, j) => {
                          const of = `b-roll ${j + 1} of clip ${i + 1}`;
                          const setPiece = (patch: Partial<DraftBroll>) => setItem(item.key, {
                            broll: item.broll!.map((b) => (b.key === piece.key ? { ...b, ...patch } : b)),
                          });
                          // A suggested name belongs to the picture it was read from: moving the recording or the moment drops it.
                          const movePiece = (patch: Partial<DraftBroll>) => setPiece(piece.suggested ? { ...patch, label: '', suggested: false } : patch);
                          return (
                            <li key={piece.key} className="studio-handedit-controls" data-testid="studio-handedit-broll" data-cutaway-key={piece.key} style={highlightKey === piece.key ? { outline: '2px solid #2563eb', outlineOffset: 2 } : undefined}>
                              <label className="studio-footage-filter">
                                <span>Label</span>
                                <input
                                  value={piece.label || ''}
                                  placeholder={cutawayOf(piece.key)?.name}
                                  maxLength={MAX_LABEL * 2}
                                  aria-label={`Label of ${of}`}
                                  data-testid="studio-handedit-broll-label"
                                  onChange={(e) => setPiece({ label: e.target.value, suggested: false })}
                                />
                                {piece.suggested ? (
                                  <em className="studio-handedit-note" data-testid="studio-handedit-broll-suggested">suggested from the picture; saving keeps it, or type your own</em>
                                ) : null}
                              </label>
                              <span className="studio-handedit-length" data-testid="studio-handedit-broll-at">
                                {(() => {
                                  const c = cutawayOf(piece.key);
                                  return `${c?.name}: ${c && c.atS !== null ? `in the video at ${formatTime(c.atS)}` : 'time in the video not known yet'}`;
                                })()}
                              </span>
                              <label className="studio-footage-filter">
                                <span>B-Roll Recording</span>
                                <select value={piece.source_id} aria-label={`Recording of ${of}`} data-testid="studio-handedit-broll-source" onChange={(e) => movePiece({ source_id: e.target.value })}>
                                  {brollable.some((r) => r.id === piece.source_id) ? null : (
                                    <option value={piece.source_id}>{`Unknown recording "${piece.source_id}" (not in the catalog, or its length is not known)`}</option>
                                  )}
                                  {brollable.map((r) => <option key={r.id} value={r.id}>{`${r.name} (${formatTime(r.durationS as number)})`}</option>)}
                                </select>
                              </label>
                              <label className="studio-footage-filter studio-handedit-time">
                                <span>Starts At</span>
                                <input value={piece.inText} aria-label={`In point of ${of}`} data-testid="studio-handedit-broll-in" onChange={(e) => movePiece({ inText: e.target.value })} />
                              </label>
                              <label className="studio-footage-filter studio-handedit-time">
                                <span>Shown From</span>
                                <input value={piece.startText} aria-label={`Start time of ${of}`} data-testid="studio-handedit-broll-start" onChange={(e) => movePiece({ startText: e.target.value })} />
                              </label>
                              <label className="studio-footage-filter studio-handedit-time">
                                <span>To</span>
                                <input value={piece.endText} aria-label={`End time of ${of}`} data-testid="studio-handedit-broll-end" onChange={(e) => movePiece({ endText: e.target.value })} />
                              </label>
                              {(() => {
                                const watched = byId.get(piece.source_id);
                                return watched?.driveUrl ? (
                                  <span>
                                    <a href={watched.driveUrl} target="_blank" rel="noopener" data-testid="studio-handedit-broll-watch">Watch in Drive</a>
                                    <span className="studio-footage-session-meta">{' '}Times in that player match Starts At.</span>
                                  </span>
                                ) : null;
                              })()}
                              <CropSelect crop={piece.crop} subject={of} source={recordings?.find((r) => r.id === piece.source_id)} onPick={(crop) => setPiece({ crop })} onApplyAll={() => applyCropToAll(piece.source_id, piece.crop)} />
                              <button type="button" className="btn" aria-label={`Remove ${of}`} onClick={() => setItem(item.key, { broll: item.broll!.filter((b) => b.key !== piece.key) })}>
                                Remove b-roll
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                    {problems[i] ? <p className="studio-footage-error" role="alert">{problems[i]}</p> : null}
                    {item.type === 'clip' && openTranscript === item.key ? <ClipTranscript sourceId={item.source_id} /> : null}
                  </li>
                );
              })}
            </ol>
          )}

          <p className="studio-handedit-total" data-testid="studio-handedit-total">
            {`Total length ${formatTime(totalOf(sound))}`}
            {unsound ? ` — not counting ${countOf(unsound, 'item')} with a problem` : ''}
          </p>

          <div className="studio-handedit-add" role="group" aria-label="Add a clip">
            <label className="studio-footage-filter">
              <span>Session</span>
              <input type="search" value={filter} placeholder="Search session names" data-testid="studio-handedit-filter" onChange={(e) => setFilter(e.target.value)} />
            </label>
            <label className="studio-footage-filter studio-handedit-recording">
              <span>Recording</span>
              <select value={chosen?.id || ''} data-testid="studio-handedit-recording" onChange={(e) => setPick(e.target.value)}>
                {sessionNames.map((session) => (
                  <optgroup key={session} label={session}>
                    {matching.filter((r) => r.session === session).map((r) => {
                      const known = r.durationS !== null && r.durationS > 0;
                      return (
                        <option key={r.id} value={r.id} disabled={!known}>
                          {`${r.name} (${known ? formatTime(r.durationS as number) : 'length not known yet'})`}
                        </option>
                      );
                    })}
                  </optgroup>
                ))}
              </select>
            </label>
            <button type="button" className="btn" data-testid="studio-handedit-add" disabled={!chosen} onClick={addClip}>
              Add clip
            </button>
            <button type="button" className="btn" data-testid="studio-handedit-add-card" onClick={addCard}>
              Add title card
            </button>
          </div>
          {recordingsError ? <p className="studio-footage-error" role="alert">{recordingsError}</p> : null}
          {recordings && !recordings.length ? (
            <p className="studio-handedit-note">No recordings in this project's catalog yet, so there is nothing to add.</p>
          ) : null}
          {recordings && recordings.length && !matching.length ? (
            <p className="studio-handedit-note">{`No recording's session name contains "${filter.trim()}".`}</p>
          ) : null}
          {matching.length && !addable.length ? (
            <p className="studio-handedit-note">The length of these recordings is not known yet, so they cannot be added.</p>
          ) : null}
          {recordingsNote ? <p className="studio-handedit-note">{recordingsNote}</p> : null}

          <label className="studio-footage-filter studio-handedit-music">
            <span>Music</span>
            <select value={draft.music} aria-label="Music under the whole edit" data-testid="studio-handedit-music" onChange={(e) => change({ music: e.target.value })}>
              <option value="">No music</option>
              {draft.music && !(tracks || []).some((t) => t.id === draft.music) ? (
                <option value={draft.music}>{`Unknown track "${draft.music}" (not on the music shelf)`}</option>
              ) : null}
              {(tracks || []).map((t) => <option key={t.id} value={t.id}>{`${t.title}, ${t.artist} (${t.mood})`}</option>)}
            </select>
          </label>
          {backdrops && !backdrops.length ? (
            <p className="studio-footage-note" data-testid="studio-handedit-no-backdrops">
              Green screen is off for now: the backdrop shelf is empty. Put a backdrop picture or video in Drive › Studio › Backdrops, then ask an agent session to add it to the shelf.
            </p>
          ) : null}
          {backdropsError ? <p className="studio-footage-error" role="alert">{backdropsError}</p> : null}
          {tracksError ? <p className="studio-footage-error" role="alert">{tracksError}</p> : null}

          <div className="studio-handedit-bar">
            <button type="button" className="btn btn-save" data-testid="studio-handedit-save" disabled={saving} onClick={() => void save()}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <span className="studio-handedit-note">{draft.dirty ? 'Not saved yet.' : ''}</span>
          </div>
          {appliedNote ? <p role="status" data-testid="studio-handedit-crop-applied">{appliedNote}</p> : null}
          {refusal ? <p className="studio-footage-error" role="alert" data-testid="studio-handedit-refusal">{refusal}</p> : null}

          {draft.id ? (
            <RenderControls
              key={draft.id}
              editId={draft.id}
              unsaved={draft.dirty}
              savedAt={edits?.find((e) => e.id === draft.id)?.updatedAt || ''}
              musicTitle={draft.music ? ((tracks || []).find((t) => t.id === draft.music)?.title || '') : ''}
            />
          ) : null}

          {readBack ? (
            <div className="studio-handedit-saved" data-testid="studio-handedit-readback">
              <p>
                {`Saved. Read back from the database: "${readBack.name}", ${countOf(timelineCount(readBack.items), 'item')}${musicNote(readBack.items)}, ${formatTime(totalOf(readBack.items))}.`}
              </p>
              <ol>
                {readBack.items.map((item, i) => (
                  <li key={i}>
                    {item.type === 'clip'
                      ? `${nameOf(item.source_id)}: ${formatTime(item.in_s)} to ${formatTime(item.out_s)}`
                        + (item.overlays || []).map((o) => `; "${o.text}" at the ${o.position}, ${formatTime(o.start_s)} to ${formatTime(o.end_s)}`).join('')
                        + (item.green_screen ? `; green screen over ${(backdrops || []).find((b) => b.id === item.green_screen!.backdrop_id)?.title || item.green_screen.backdrop_id}` : '')
                        + (item.broll || []).map((b) => `; b-roll ${nameOf(b.source_id)}${b.label ? ` ("${b.label}")` : ''} from ${formatTime(b.in_s)}, shown ${formatTime(b.start_s)} to ${formatTime(b.end_s)}`).join('')
                      : item.type === 'music'
                        ? `Music: ${(tracks || []).find((t) => t.id === item.track_id)?.title || item.track_id}`
                        : `Title card: ${item.text} (${item.seconds} s)`}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
