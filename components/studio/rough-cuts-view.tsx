import React, { useCallback, useEffect, useRef, useState } from 'react';
import { clock, lengthText } from './moments-view';

/**
 * Assets › Footage › Rough cuts (Reel Spinner 4c, SC-835).
 *
 * Dane's approval point: every rough cut the Mac Mini made, newest recording
 * first, each with a link to watch it in Drive and three buttons — Approve,
 * Skip, Send back (which needs a note saying what to change). Nothing goes
 * further without his yes: the Mini only finishes an edit he approved.
 *
 * The screen writes only the verdict, his note and the YouTube text
 * (POST /api/studio/rough-cuts/:id/review → lib/videoEditsStore.js
 * reviewEdit, which refuses a step out of order).
 *
 * THE YOUTUBE TEXT (Reel Spinner 6a, SC-839). Each card carries the title,
 * description and tags the Mac Mini wrote, in boxes he can change. Save
 * writes what he changed; Approve sends what he changed WITH the verdict, so
 * what goes to YouTube is what was in the boxes. Only the boxes he changed are
 * sent: a box he left alone keeps whatever the database holds, which may be
 * text the Mini wrote after the screen was opened. The Mini only ever writes
 * into an EMPTY box, so a word he typed is never overwritten. After every verdict the list
 * is read again from the database, so what is shown is what was saved — the
 * same picture a reload gives.
 *
 * Every empty screen says WHY (CLAUDE.md landmine 17): the Mini has not made
 * any, it is still making some, or nothing is waiting for you.
 *
 * Server half: routes/studioRoughCuts.js, lib/studioRoughCuts.js.
 */

export type Group = 'waiting' | 'approved' | 'skipped' | 'sent_back';

export type RoughCut = {
  id: string;
  sourceId: string;
  recordingName: string;
  recordedAt: string;
  recordingLengthS: number | null;
  kind: 'full' | 'short';
  momentIndex: number | null;
  status: string;
  group: Group;
  lengthS: number;
  savedS: number | null;
  moment: { startS: number; endS: number; score: number; reasons: string[]; quote: string } | null;
  watchUrl: string | null;
  /** The track under it, read-only (SC-837 picks it; lib/studioMusicShelf.js names it). */
  music: { trackId: string; label: string };
  daneNote: string;
  recutCount: number;
  recutProblem?: string;
  /** The YouTube text (6a). `missing` says why a box is empty, '' when all three are written. */
  youtube?: YoutubeText;
  /** The Start at box (SC-987): shown only when `canSet`; `last` is what the Mac Mini did with his last ask. */
  startAt?: StartAt;
  /** The Re-cut with the cleaner sound button (SC-1002): shown only when `canRecut`. */
  sound?: SoundRecut;
  /** On YouTube (6c): its page in YouTube Studio, where he makes it public. '' otherwise. */
  youtubeUrl?: string;
  /** Not uploaded (6c): the reason, starting "Not uploaded to YouTube: ". '' otherwise. */
  uploadProblem?: string;
  updatedAt: string;
};

export type SoundRecut = {
  canRecut: boolean;
  /** The recording whose sound the cut was made with, and the one now chosen. */
  madeWith: string;
  available: string;
  last: { state: 'waiting' | 'done' | 'refused'; reason: string } | null;
};

/** What the card says about the cleaner-sound offer and its last press, or '' when neither applies. */
export function soundLine(sound: SoundRecut | undefined): string {
  if (!sound) return '';
  if (sound.last?.state === 'waiting') return 'Re-cut with the cleaner sound: waiting for the Mac Mini. The new rough cut should be here within a few minutes — press Refresh to look.';
  if (sound.last?.state === 'refused' && !sound.canRecut) return `Re-cut with the cleaner sound did not happen: ${sound.last.reason}`;
  if (sound.canRecut) {
    const why = sound.last?.state === 'refused' ? ` The last try did not work: ${sound.last.reason}` : '';
    return `Made with ${sound.madeWith}'s sound; ${sound.available}'s sound is now available — it was lined up after this was cut.${why}`;
  }
  return '';
}

export type StartAt = {
  canSet: boolean;
  opensAtS: number | null;
  endsAtS: number | null;
  last: { state: 'waiting' | 'done' | 'refused'; startS: number | null; snappedS: number | null; reason: string } | null;
};

/**
 * "0:12", "1:05", "1:02:03", "12" or "12.5" → seconds, or an error sentence.
 * Minutes and seconds are each under 60 once there is a bigger unit in front.
 */
export function parseStartTime(input: string): { ok: true; seconds: number } | { ok: false; why: string } {
  const raw = input.trim();
  if (!raw) return { ok: false, why: 'Type the time the rough cut should start at, like 0:12.' };
  const parts = raw.split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p.trim()))) {
    return { ok: false, why: `"${raw}" is not a time. Type it like 0:12 or 1:05.` };
  }
  const nums = parts.map((p) => Number(p.trim()));
  if (nums.slice(1).some((n) => n >= 60)) return { ok: false, why: `"${raw}" is not a time: seconds and minutes after the first part must be under 60.` };
  return { ok: true, seconds: nums.reduce((total, n) => total * 60 + n, 0) };
}

/** What the card says about its last "Start at" ask, or '' when there was none. */
export function startAtLine(startAt: StartAt | undefined): string {
  const last = startAt?.last;
  if (!last) return '';
  const asked = last.startS === null ? '' : clock(last.startS);
  if (last.state === 'waiting') return `Re-cut from ${asked} sent to the Mac Mini — the new rough cut should be here within a few minutes. Press Refresh to look.`;
  if (last.state === 'refused') return last.reason || `The re-cut from ${asked} could not be made.`;
  const at = last.snappedS === null ? asked : clock(last.snappedS);
  return `Cut from ${at}${asked && asked !== at ? ` (you asked for ${asked}; moved to the start of the word)` : ''}.`;
}

/** routes/studioRoughCuts.js manualSteps (SC-967): Auto/Manual for re-cuts and YouTube text. */
export type ManualSteps = {
  recut: { mode: 'auto' | 'manual'; requested: string[] };
  youtubeCopy: { mode: 'auto' | 'manual'; requested: string[] };
  error: string;
};

export type StepName = 'recut' | 'youtube_copy';

/**
 * What a Manual step says on a card, or null when it is not held for Dane.
 * `waiting` = he has not pressed the button; otherwise he has, and the Mac
 * Mini has not picked it up yet. Said in words, never just a stalled card.
 */
export function manualStepLine(
  edit: Pick<RoughCut, 'id' | 'status' | 'youtube'>,
  manual: ManualSteps | undefined,
  step: StepName,
): { text: string; button: string; waiting: boolean } | null {
  if (!manual) return null;
  const mine = (ids: string[]) => ids.some((i) => i.toLowerCase() === edit.id.toLowerCase());
  if (step === 'recut') {
    if (manual.recut.mode !== 'manual' || edit.status !== 'sent_back') return null;
    return mine(manual.recut.requested)
      ? { text: 'Re-cut: asked — waiting for the Mac Mini.', button: '', waiting: false }
      : { text: 'Re-cut: waiting for you.', button: 'Re-cut now', waiting: true };
  }
  const yt = edit.youtube;
  const empty = Boolean(yt) && (!yt!.title.trim() || !yt!.description.trim() || !yt!.tags.length);
  if (manual.youtubeCopy.mode !== 'manual' || !TEXT_EDITABLE.includes(edit.status) || !empty) return null;
  return mine(manual.youtubeCopy.requested)
    ? { text: 'YouTube text: asked — waiting for the Mac Mini.', button: '', waiting: false }
    : { text: 'YouTube text: waiting for you.', button: 'Write YouTube text', waiting: true };
}

export type YoutubeText = { title: string; description: string; tags: string[]; missing: string };

/** lib/studioRoughCuts.js youtubeOf's sentence when the Mini left no reason of its own. */
const PROMISED_SOON = 'YouTube text not written yet: the Mac Mini writes it within';

/**
 * The line above the empty YouTube boxes (SC-967). The "within a few minutes"
 * promise is false whenever the step is not Auto, so it is dropped where the
 * Manual line already speaks and replaced where nothing else does. A reason the
 * Mini wrote itself is always kept.
 */
export function youtubeMissingNote(
  edit: Pick<RoughCut, 'id' | 'status' | 'youtube'>,
  manual: ManualSteps | undefined,
): string {
  const missing = edit.youtube?.missing || '';
  if (!manual || !missing.startsWith(PROMISED_SOON)) return missing;
  if (manual.youtubeCopy.mode === 'manual') {
    return manualStepLine(edit, manual, 'youtube_copy')
      ? ''
      : 'YouTube text not written. It is set to Manual, so nothing writes it on its own.';
  }
  return manual.error ? 'YouTube text not written yet, and whether the Mac Mini may write it could not be read.' : missing;
}

/** YouTube's own limits; lib/videoEditsStore.js reviewEdit holds the same two. */
export const TITLE_MAX = 100;
export const DESCRIPTION_MAX = 5000;

/** The statuses whose text he may still change here (the store refuses uploading and on_youtube). */
const TEXT_EDITABLE = ['review', 'approved', 'finished'];

/** "tennis, delray beach ,, kids" → ["tennis", "delray beach", "kids"]. */
export function tagsFromText(value: string): string[] {
  return value.split(',').map((t) => t.trim()).filter(Boolean);
}

export type TextChange = { youtubeTitle?: string; youtubeDescription?: string; youtubeTags?: string[] };

/** Only the boxes that differ from what was loaded. */
export function changedText(
  loaded: YoutubeText | undefined,
  boxes: { title: string; description: string; tags: string },
): TextChange {
  const was = loaded || { title: '', description: '', tags: [], missing: '' };
  const out: TextChange = {};
  if (boxes.title.trim() !== was.title.trim()) out.youtubeTitle = boxes.title.trim();
  if (boxes.description.trim() !== was.description.trim()) out.youtubeDescription = boxes.description.trim();
  const tags = tagsFromText(boxes.tags);
  if (JSON.stringify(tags) !== JSON.stringify(was.tags)) out.youtubeTags = tags;
  return out;
}

/** GET /api/studio/rough-cuts — lib/studioRoughCuts.js roughCutsView. */
export type RoughCuts = {
  edits: RoughCut[];
  counts: Record<Group | 'making', number>;
  truncated: boolean;
  /** The waiting cuts are read on their own; true only if THAT read hit the limit. */
  waitingTruncated?: boolean;
  readLimit: number;
  momentsError: string;
  manual?: ManualSteps;
  /** Why the Start at box is off ('' when it works). */
  startAtError?: string;
  soundError?: string;
};

type Api = (path: string, options?: RequestInit) => Promise<Record<string, any>>;

function getApp(): { api?: Api } | null {
  return ((window as unknown as { App?: { api?: Api } }).App) || null;
}

export const ROUGH_CUTS_PATH = '/api/studio/rough-cuts';
const STEP_REQUESTS_PATH = '/api/studio/step-requests';

/** The same event footage-panel.tsx listens for (PROJECT_SWITCH_EVENT there). */
const PROJECT_SWITCH = 'projectContext:session-changed';

export const GROUPS: { id: Group; label: (n: number) => string }[] = [
  { id: 'waiting', label: (n) => `${n} waiting for you` },
  { id: 'approved', label: (n) => `${n} approved` },
  { id: 'skipped', label: (n) => `${n} skipped` },
  { id: 'sent_back', label: (n) => `${n} sent back` },
];

/** What the Mini has done since he approved it; '' while it just sits approved. */
const AFTER_APPROVAL: Record<string, string> = {
  // The finished file waits on the Mac Mini for the YouTube upload (6c).
  finished: 'finished, waiting to upload',
  uploading: 'uploading to YouTube',
  on_youtube: 'on YouTube (private)',
};

/**
 * The sentence shown instead of the list, or '' when there is a list to show.
 * Names the reason the list is empty, never just "nothing here".
 */
export function emptySentence(view: Pick<RoughCuts, 'counts'>, group: Group): string {
  const c = view.counts;
  const made = c.waiting + c.approved + c.skipped + c.sent_back;
  if (!made) {
    return c.making
      ? `No rough cuts yet: the Mac Mini is making ${c.making}. Each one appears here once it is uploaded to Drive.`
      : 'No rough cuts yet: the Mac Mini has not made any. It makes them once a recording\'s moments are scored.';
  }
  if (c[group]) return '';
  switch (group) {
    case 'waiting':
      return c.making
        ? `Nothing waiting for you. The Mac Mini is making ${c.making} more.`
        : 'Nothing waiting for you: every rough cut has your answer.';
    case 'approved': return 'Nothing approved yet.';
    case 'skipped': return 'Nothing skipped.';
    default: return 'Nothing sent back.';
  }
}

export function editTitle(edit: Pick<RoughCut, 'kind' | 'moment'>): string {
  if (edit.kind === 'full') return 'Full edit';
  return edit.moment ? `Short from ${clock(edit.moment.startS)}` : 'Short';
}

export function lengthLine(edit: Pick<RoughCut, 'lengthS' | 'savedS'>): string {
  const saved = edit.savedS === null
    ? 'time saved not known (the recording\'s length was not read)'
    : `${lengthText(edit.savedS)} taken out`;
  return `${lengthText(edit.lengthS)} long · ${saved}`;
}

/** What has happened to it, for anything no longer waiting. */
export function verdictLine(
  edit: Pick<RoughCut, 'status' | 'group' | 'daneNote'> & Partial<Pick<RoughCut, 'recutCount' | 'recutProblem' | 'uploadProblem'>>,
): string {
  if (edit.group === 'waiting') return edit.recutProblem ? edit.recutProblem.charAt(0).toUpperCase() + edit.recutProblem.slice(1) : (edit.recutCount && edit.daneNote ? `Re-cut from your note: "${edit.daneNote}"` : '');
  if (edit.group === 'approved') {
    if (edit.uploadProblem) return `Approved — ${edit.uploadProblem.charAt(0).toLowerCase()}${edit.uploadProblem.slice(1).replace(/\.$/, '')}.`;
    const after = AFTER_APPROVAL[edit.status];
    return after ? `Approved — ${after}.` : 'Approved — the Mac Mini will finish it.';
  }
  if (edit.group === 'skipped') return 'Skipped — it will not be finished.';
  if (edit.group === 'sent_back') return edit.daneNote ? `Sent back: "${edit.daneNote}"` : 'Sent back.';
  return '';
}

function shortDate(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

type Verdict = ({ status: 'approved' | 'skipped' | 'sent_back' | 'finished' } | { status?: undefined }) & { daneNote?: string } & TextChange;

function RoughCutItem({ edit, momentsError, onVerdict, manual, onAsk, onStart, onSound, startAtError, soundError }: {
  edit: RoughCut;
  momentsError: string;
  onVerdict: (edit: RoughCut, verdict: Verdict) => Promise<string>;
  manual?: ManualSteps;
  onAsk?: (edit: RoughCut, step: StepName) => Promise<string>;
  onStart?: (edit: RoughCut, startS: number) => Promise<string>;
  onSound?: (edit: RoughCut) => Promise<string>;
  startAtError?: string;
  soundError?: string;
}): React.ReactElement {
  const [startText, setStartText] = useState('');
  const [sendingBack, setSendingBack] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const yt = edit.youtube;
  const missingNote = youtubeMissingNote(edit, manual);
  const [title, setTitle] = useState(yt?.title || '');
  const [description, setDescription] = useState(yt?.description || '');
  const [tags, setTags] = useState((yt?.tags || []).join(', '));
  // A fresh read (after a save, or the Mini writing) refills the boxes.
  const loadedTitle = yt?.title || '';
  const loadedDescription = yt?.description || '';
  const loadedTags = (yt?.tags || []).join(', ');
  useEffect(() => {
    setTitle(loadedTitle);
    setDescription(loadedDescription);
    setTags(loadedTags);
  }, [loadedTitle, loadedDescription, loadedTags]);
  const boxes = { title, description, tags };
  const changes = changedText(yt, boxes);
  const changed = Object.keys(changes).length > 0;
  const textEditable = TEXT_EDITABLE.includes(edit.status);

  const give = async (verdict: Verdict) => {
    setBusy(true);
    setProblem('');
    const failed = await onVerdict(edit, verdict);
    setBusy(false);
    if (failed) setProblem(failed);
  };

  const sendBack = (event: React.FormEvent) => {
    event.preventDefault();
    if (!note.trim()) {
      setProblem('Say what to change before sending it back.');
      return;
    }
    void give({ status: 'sent_back', daneNote: note.trim() });
  };

  const startLine = startAtLine(edit.startAt);
  const startWaiting = edit.startAt?.last?.state === 'waiting';
  const recut = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = parseStartTime(startText);
    if (!parsed.ok) { setProblem(parsed.why); return; }
    const { opensAtS, endsAtS } = edit.startAt || { opensAtS: null, endsAtS: null };
    if (endsAtS !== null && parsed.seconds >= endsAtS) { setProblem(`${clock(parsed.seconds)} is past the end of this edit, which ends at ${clock(endsAtS)}.`); return; }
    if (opensAtS !== null && parsed.seconds <= opensAtS) { setProblem(`This rough cut already starts at ${clock(opensAtS)}; type a later time.`); return; }
    setBusy(true);
    setProblem('');
    const failed = await onStart?.(edit, parsed.seconds);
    setBusy(false);
    if (failed) setProblem(failed); else setStartText('');
  };
  const date = shortDate(edit.recordedAt);
  const verdict = verdictLine(edit);
  return (
    <li className="studio-roughcut" data-testid="studio-roughcut" data-edit-id={edit.id}>
      <div className="studio-moment-head">
        {edit.moment ? (
          <span className="studio-moment-score" aria-label={`Score ${edit.moment.score} out of 100`}>{edit.moment.score}</span>
        ) : null}
        <strong>{editTitle(edit)}</strong>
        <span className="studio-roughcut-of">{`${edit.recordingName}${date ? ` · ${date}` : ''}`}</span>
      </div>
      <p className="studio-roughcut-line">
        {lengthLine(edit)}
        {edit.recutCount ? ` · recut ${edit.recutCount} time${edit.recutCount === 1 ? '' : 's'}` : ''}
        {' · '}
        {edit.watchUrl ? (
          <a href={edit.watchUrl} target="_blank" rel="noopener" title="Opens the rough cut in Google Drive (new tab)">
            Watch in Drive
          </a>
        ) : (
          <span>No rough cut file was recorded for it</span>
        )}
      </p>
      <p className="studio-roughcut-line" data-testid="studio-roughcut-music">{`Music: ${edit.music?.label || 'No music picked'}`}</p>
      {edit.kind === 'short' && !edit.moment ? (
        <p className="studio-moments-note">
          {momentsError
            ? `Its score could not be read: ${momentsError}`
            : 'The moment it was cut from is no longer in the recording\'s scores (it may have been scored again).'}
        </p>
      ) : null}
      {edit.moment?.quote ? <blockquote className="studio-moment-quote">{edit.moment.quote}</blockquote> : null}
      {edit.moment?.reasons.length ? (
        <ul className="studio-moment-reasons">
          {edit.moment.reasons.map((reason, i) => <li key={i}>{reason}</li>)}
        </ul>
      ) : null}
      {verdict ? <p className="studio-roughcut-verdict" data-testid="studio-roughcut-verdict">{verdict}</p> : null}
      {(['recut', 'youtube_copy'] as StepName[]).map((step) => {
        const line = manualStepLine(edit, manual, step);
        if (!line) return null;
        return (
          <p key={step} className="studio-moments-note" data-testid={`studio-roughcut-manual-${step}`}>
            {line.text}
            {line.button ? (
              <>
                {' '}
                <button type="button" className="btn" disabled={busy} data-testid={`studio-roughcut-ask-${step}`}
                  onClick={async () => { setBusy(true); setProblem(''); const failed = await onAsk?.(edit, step); setBusy(false); if (failed) setProblem(failed); }}>
                  {line.button}
                </button>
              </>
            ) : null}
          </p>
        );
      })}
      {startLine ? <p className="studio-moments-note" data-testid="studio-roughcut-start-line">{startLine}</p> : null}
      {soundLine(edit.sound) ? <p className="studio-moments-note" data-testid="studio-roughcut-sound-line">{soundLine(edit.sound)}</p> : null}
      {edit.sound?.canRecut && !soundError && edit.sound.last?.state !== 'waiting' ? (
        <div className="studio-roughcut-actions">
          <button type="button" className="btn" disabled={busy} data-testid="studio-roughcut-sound-button"
            title="Free — no AI. Works with Pause AI on."
            onClick={async () => { setBusy(true); setProblem(''); const failed = await onSound?.(edit); setBusy(false); if (failed) setProblem(failed); }}>
            Re-cut with the cleaner sound
          </button>
          <span className="studio-roughcut-count">Free — No AI</span>
        </div>
      ) : null}
      {edit.sound?.canRecut && soundError ? (
        <p className="studio-moments-note" data-testid="studio-roughcut-sound-off">{soundError}</p>
      ) : null}
      {edit.startAt?.canSet && startAtError ? (
        <p className="studio-moments-note" data-testid="studio-roughcut-start-off">{startAtError}</p>
      ) : null}
      {edit.startAt?.canSet && !startAtError ? (
        <form className="studio-roughcut-startat" onSubmit={recut} aria-label="Re-cut from a later start" data-testid="studio-roughcut-startat">
          <label className="studio-footage-filter" htmlFor={`roughcut-start-${edit.id}`}>
            <span>Start At</span>
            <span className="studio-roughcut-count">Free — No AI</span>
          </label>
          <input
            id={`roughcut-start-${edit.id}`}
            data-testid="studio-roughcut-start-input"
            type="text"
            inputMode="decimal"
            placeholder="0:12"
            value={startText}
            onChange={(e) => setStartText(e.target.value)}
          />
          <p className="studio-moments-note" data-testid="studio-roughcut-start-clock">
            {`Time in the original recording, not in this video (the pauses cut out make this video shorter)${edit.startAt?.opensAtS != null ? `; this cut now opens at ${clock(edit.startAt.opensAtS)}` : ''}.`}
          </p>
          <div className="studio-roughcut-actions">
            <button type="submit" className="btn" disabled={busy || startWaiting} data-testid="studio-roughcut-start-button">
              Re-cut from here
            </button>
          </div>
        </form>
      ) : null}
      {edit.youtubeUrl ? (
        <p className="studio-roughcut-line" data-testid="studio-roughcut-on-youtube">
          <a href={edit.youtubeUrl} target="_blank" rel="noopener" title="Opens the video in YouTube Studio (new tab), where you can make it public">
            Open in YouTube Studio
          </a>
          {' · it is Private until you make it public there'}
        </p>
      ) : null}
      <div className="studio-roughcut-youtube" data-testid="studio-roughcut-youtube">
        {missingNote ? <p className="studio-moments-note" data-testid="studio-roughcut-youtube-missing">{missingNote}</p> : null}
        <label className="studio-footage-filter" htmlFor={`roughcut-title-${edit.id}`}>
          <span>YouTube Title</span>
          <span className="studio-roughcut-count">{`${title.trim().length} / ${TITLE_MAX}`}</span>
        </label>
        <input
          id={`roughcut-title-${edit.id}`}
          data-testid="studio-roughcut-title"
          type="text"
          maxLength={TITLE_MAX}
          value={title}
          readOnly={!textEditable}
          onChange={(e) => setTitle(e.target.value)}
        />
        <label className="studio-footage-filter" htmlFor={`roughcut-description-${edit.id}`}>
          <span>Description</span>
          <span className="studio-roughcut-count">{`${description.trim().length} / ${DESCRIPTION_MAX}`}</span>
        </label>
        <textarea
          id={`roughcut-description-${edit.id}`}
          data-testid="studio-roughcut-description"
          rows={8}
          maxLength={DESCRIPTION_MAX}
          value={description}
          readOnly={!textEditable}
          onChange={(e) => setDescription(e.target.value)}
        />
        <label className="studio-footage-filter" htmlFor={`roughcut-tags-${edit.id}`}>
          <span>Tags</span>
          <span className="studio-roughcut-count">Separated by Commas</span>
        </label>
        <input
          id={`roughcut-tags-${edit.id}`}
          data-testid="studio-roughcut-tags"
          type="text"
          value={tags}
          readOnly={!textEditable}
          onChange={(e) => setTags(e.target.value)}
        />
        {textEditable && edit.status !== 'review' ? (
          <div className="studio-roughcut-actions">
            <button type="button" className="btn btn-save" disabled={busy || !changed} onClick={() => void give({ ...changes })}>
              Save text
            </button>
          </div>
        ) : null}
      </div>
      {edit.status === 'failed' && edit.uploadProblem ? (
        <div className="studio-roughcut-actions">
          <button type="button" className="btn btn-primary" disabled={busy} data-testid="studio-roughcut-upload-again"
            onClick={() => void give({ status: 'finished' })}>
            {busy ? 'Sending again…' : 'Upload again'}
          </button>
        </div>
      ) : null}
      {edit.status === 'review' && !sendingBack ? (
        <div className="studio-roughcut-actions">
          <button type="button" className="btn btn-save" disabled={busy || !changed} onClick={() => void give({ ...changes })}>
            Save text
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void give({ status: 'approved', ...changes })}>
            Approve
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void give({ status: 'skipped' })}>
            Skip
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => { setSendingBack(true); setProblem(''); }}>
            Send back
          </button>
        </div>
      ) : null}
      {edit.status === 'review' && sendingBack ? (
        <form className="studio-roughcut-sendback" onSubmit={sendBack} aria-label="Send this rough cut back">
          <label className="studio-footage-filter" htmlFor={`roughcut-note-${edit.id}`}>
            <span>What to Change</span>
          </label>
          <textarea
            id={`roughcut-note-${edit.id}`}
            data-testid="studio-roughcut-note"
            rows={3}
            value={note}
            placeholder="e.g. start at the second sentence, and cut the bit about the weather"
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="studio-roughcut-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>Send back</button>
            <button type="button" className="btn" disabled={busy} onClick={() => { setSendingBack(false); setProblem(''); }}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      {problem ? <p className="studio-footage-error" role="alert">{problem}</p> : null}
    </li>
  );
}

export default function RoughCutsView(): React.ReactElement {
  const [view, setView] = useState<RoughCuts | null>(null);
  const [error, setError] = useState('');
  const [group, setGroup] = useState<Group>('waiting');
  const [done, setDone] = useState('');
  const seq = useRef(0);

  const load = useCallback(async (): Promise<boolean> => {
    const api = getApp()?.api;
    if (typeof api !== 'function') {
      setError('The admin app is still loading — try again in a moment.');
      return false;
    }
    const mine = ++seq.current;
    try {
      const body = await api(ROUGH_CUTS_PATH);
      if (mine !== seq.current) return false;
      if (!body?.ok) {
        setError(body?.error?.message || 'The rough cuts could not be read.');
        return false;
      }
      setError('');
      setView(body.data as RoughCuts);
      return true;
    } catch (err) {
      if (mine === seq.current) setError(err instanceof Error ? err.message : 'The rough cuts could not be read.');
      return false;
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onSwitch = () => {
      seq.current += 1;
      setView(null);
      setDone('');
      void load();
    };
    window.addEventListener(PROJECT_SWITCH, onSwitch);
    return () => window.removeEventListener(PROJECT_SWITCH, onSwitch);
  }, [load]);

  /** '' when saved; otherwise what went wrong, shown on that rough cut. */
  /** '' when the button press was saved; otherwise what went wrong. */
  const onAsk = useCallback(async (edit: RoughCut, step: StepName): Promise<string> => {
    const api = getApp()?.api;
    if (typeof api !== 'function') return 'The admin app is still loading — try again in a moment.';
    try {
      const body = await api(STEP_REQUESTS_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step, subjectId: edit.id }),
      });
      if (!body?.ok) { void load(); return `Not asked: ${body?.error?.message || 'the server did not confirm it'}`; }
    } catch (err) {
      void load();
      return `Not asked: ${err instanceof Error ? err.message : 'the request failed'}`;
    }
    if (!(await load())) setDone('Asked. The list could not be read again — Refresh to see it.');
    return '';
  }, [load]);

  /** '' when the new start was saved; otherwise what went wrong. */
  const onStart = useCallback(async (edit: RoughCut, startS: number): Promise<string> => {
    const api = getApp()?.api;
    if (typeof api !== 'function') return 'The admin app is still loading — try again in a moment.';
    try {
      const body = await api(`${ROUGH_CUTS_PATH}/${encodeURIComponent(edit.id)}/start-at`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startS }),
      });
      if (!body?.ok || body?.data?.startS !== startS) {
        void load();
        return `Not saved: ${body?.error?.message || 'the server did not confirm it'}`;
      }
    } catch (err) {
      void load();
      return `Not saved: ${err instanceof Error ? err.message : 'the request failed'}`;
    }
    setDone(`Sent to the Mac Mini: re-cut ${editTitle(edit)} of ${edit.recordingName} from ${clock(startS)}.`);
    if (!(await load())) setDone((d) => `${d} The list could not be read again — Refresh to see it.`);
    return '';
  }, [load]);

  /** '' when the request was saved; otherwise what went wrong. */
  const onSound = useCallback(async (edit: RoughCut): Promise<string> => {
    const api = getApp()?.api;
    if (typeof api !== 'function') return 'The admin app is still loading — try again in a moment.';
    try {
      const body = await api(`${ROUGH_CUTS_PATH}/${encodeURIComponent(edit.id)}/recut-sound`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!body?.ok || String(body?.data?.editId || '').toLowerCase() !== edit.id.toLowerCase()) {
        void load();
        return `Not saved: ${body?.error?.message || 'the server did not confirm it'}`;
      }
    } catch (err) {
      void load();
      return `Not saved: ${err instanceof Error ? err.message : 'the request failed'}`;
    }
    setDone(`Sent to the Mac Mini: re-cut ${editTitle(edit)} of ${edit.recordingName} with the cleaner sound.`);
    if (!(await load())) setDone((d) => `${d} The list could not be read again — Refresh to see it.`);
    return '';
  }, [load]);

  const onVerdict = useCallback(async (edit: RoughCut, verdict: Verdict): Promise<string> => {
    const api = getApp()?.api;
    if (typeof api !== 'function') return 'The admin app is still loading — try again in a moment.';
    try {
      const body = await api(`${ROUGH_CUTS_PATH}/${encodeURIComponent(edit.id)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(verdict),
      });
      if (!body?.ok || (verdict.status && body?.data?.status !== verdict.status)) {
        // Read the list again: a refusal (409, someone else's answer landed
        // first) means the buttons shown are stale.
        void load();
        return `Not saved: ${body?.error?.message || 'the server did not confirm it'}`;
      }
    } catch (err) {
      void load();
      return `Not saved: ${err instanceof Error ? err.message : 'the request failed'}`;
    }
    const word = verdict.status === 'approved' ? 'Approved'
      : verdict.status === 'skipped' ? 'Skipped'
        : verdict.status === 'sent_back' ? 'Sent back'
          : verdict.status === 'finished' ? 'Sent to upload again' : 'YouTube text saved';
    setDone(`${word}: ${editTitle(edit)} of ${edit.recordingName}.`);
    // Read the list again, so the screen shows what the database now holds.
    if (!(await load())) setDone((d) => `${d} The list could not be read again — Refresh to see it.`);
    return '';
  }, [load]);

  if (error && !view) return <p className="studio-footage-error" role="alert">{`Rough cuts not shown: ${error}`}</p>;
  if (!view) return <p className="studio-footage-empty">Loading the rough cuts…</p>;

  const shown = view.edits.filter((e) => e.group === group);
  const sentence = emptySentence(view, group);

  return (
    <div className="studio-roughcuts" data-testid="studio-roughcuts">
      <div className="studio-roughcuts-counts" role="group" aria-label="Show rough cuts">
        {GROUPS.map((g, i) => (
          <React.Fragment key={g.id}>
            {i ? <span aria-hidden="true">·</span> : null}
            <button
              type="button"
              className="studio-roughcuts-count"
              aria-pressed={group === g.id}
              data-testid={`studio-roughcuts-${g.id}`}
              onClick={() => setGroup(g.id)}
            >
              {g.label(view.counts[g.id] || 0)}
            </button>
          </React.Fragment>
        ))}
        <button type="button" className="btn studio-roughcuts-refresh" onClick={() => void load()}>Refresh</button>
      </div>
      {view.truncated ? (
        <p className="studio-moments-note">{view.waitingTruncated
          ? `More than ${view.readLimit} rough cuts are waiting for you; only ${view.readLimit} are shown, so these counts are a minimum.`
          : `Only ${view.readLimit} of the answered rough cuts were read, so those counts are a minimum. Every rough cut waiting for you is shown.`}</p>
      ) : null}
      {error ? <p className="studio-footage-error" role="alert">{error}</p> : null}
      {view.soundError && !view.edits.some((e) => e.sound?.canRecut) ? <p className="studio-moments-note" data-testid="studio-roughcuts-sound-error">{view.soundError}</p> : null}
      {view.manual?.error ? <p className="studio-footage-error" role="alert" data-testid="studio-roughcuts-manual-error">{view.manual.error}</p> : null}
      {done ? <p className="studio-moments-note" role="status" data-testid="studio-roughcuts-done">{done}</p> : null}
      {sentence ? (
        <p className="studio-footage-empty" data-testid="studio-roughcuts-empty">{sentence}</p>
      ) : (
        <ol className="studio-moments-list" data-ui-no-sideways="rough cuts">
          {shown.map((edit) => (
            <RoughCutItem key={edit.id} edit={edit} momentsError={view.momentsError} onVerdict={onVerdict} manual={view.manual} onAsk={onAsk} onStart={onStart} onSound={onSound} startAtError={view.startAtError} soundError={view.soundError} />
          ))}
        </ol>
      )}
    </div>
  );
}
