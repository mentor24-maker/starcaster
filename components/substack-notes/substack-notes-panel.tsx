import React, { useCallback, useEffect, useRef, useState } from 'react';
import { agoText, whenText, MINI_STALE_MS, type BrowserCheck } from '../youtube-outreach/youtube-outreach-panel';
import DraftChooser, { keptOptions, type DraftOption } from '../outreach-wizard/draft-chooser';
import ReasonPicker, { decisionNotice, rejectNotice, rejectProblem, type DecisionFeedback, type RejectReason } from '../outreach-wizard/reason-picker';
import { done as stripDone, end, endAll, failed as stripFailed, saved as stripSaved } from '../admin-messages';
import { confirmDialog } from '../admin-dialog';

/**
 * Engage › Substack Notes — where Dane feeds the Substack Notes agent: ideas
 * for Notes of his own, other people's Notes to reply to, restack or like,
 * and the account-wide settings. Substack Notes 2/7 (task 86bcet6g7).
 *
 * A React island in the frozen vanilla app, mounted into
 * #substackNotesReactRoot by react-entry.js. Data: /api/engage/substack-notes
 * (routes/substackNotes.js over lib/substackNotesStore.js, slice 1/7).
 * Nothing here posts; everything added waits as an `idea`.
 *
 * DRAFTS AND APPROVAL (3/7, task 86bcet6pa). An idea or a reply row has
 * "Write a draft"; the AI's words land on the Approvals tab in an editable
 * box, beside Approve / Reject / Write Another. A restack or a like has no
 * words, so it is on Approvals from the moment it is added, with just Approve
 * and Reject. Approve sends the box's text and the SERVER checks it against
 * the account's rules (link setting, words to avoid, length), so an edit
 * cannot approve something the rules forbid; its refusal is shown as said.
 *
 * THREE TO CHOOSE FROM (Outreach wizard 11/19, task 86bcrmbmy). Write a draft
 * — and both scheduled passes — now write three Notes or replies, each with a
 * short label naming its approach, shown by the shared
 * components/outreach-wizard/draft-chooser.tsx that Reddit and YouTube use.
 * Picking one makes it the editable box; Approve sends its words and which one
 * was picked. A draft written before then has no options and keeps its single
 * box with Write Another.
 *
 * The shape is components/youtube-outreach/youtube-outreach-panel.tsx's on
 * purpose: the server owns every rule and this screen shows its sentence when
 * it refuses; it (re)loads when its page is SHOWN and when the project is
 * SWITCHED, and drops a reply that lands after a newer request or a switch.
 *
 * POSTED (6/7, task 86bcet7qr). The Mini's posting worker
 * (workers/youtube-outreach/adapters/substack.js) takes approved items. An
 * approved row says why it is still waiting, in the worker's words ("waiting
 * for tomorrow's allowance"); the Posted tab lists what went out, when, the
 * link and the screenshot, what failed and why, and any row the worker could
 * not prove either way as "check this one by hand" — it is never retried.
 *
 * WATCHING HIS NEW CONTENT (4/7, task 86bcet775). The Ideas tab says what is
 * watched — "Watching: YouTube ✓, Substack ✓, Blog ✓ (last checked 9 minutes
 * ago)" — and, for any source that is not, why. Settings has "Draft a Note for
 * my latest piece". The pass itself runs on a schedule on the server
 * (lib/substackNotesContentWatch.js); this screen only reads what it saved.
 *
 * EMPTY IS ALWAYS EXPLAINED (CLAUDE.md landmine 17): "no ideas yet", "no
 * Notes to engage with yet", "no topics yet", "nothing saved yet", and a read
 * that fails names WHICH read failed.
 */

const ITEMS_PATH = '/api/engage/substack-notes/items';
const SETTINGS_PATH = '/api/engage/substack-notes/settings';
const TOPIC_PLAN_PATH = '/api/engage/substack-notes/topic-schedule';
const WATCH_STATUS_PATH = '/api/engage/substack-notes/watch-status';
const WATCH_LATEST_PATH = '/api/engage/substack-notes/watch-content/latest';

/** The window event public/js/projectContext.js emits on every project switch. */
export const PROJECT_SWITCH_EVENT = 'projectContext:session-changed';

export type NoteItem = {
  id: string;
  accountKey: string;
  kind: string;
  source: string;
  ideaText: string;
  contentUrl: string;
  contentTitle: string;
  targetUrl: string;
  targetText: string;
  draftText: string;
  finalText: string;
  /** 11/19: the Notes or replies to choose from — kept and dropped, in order. Empty on an older draft. */
  draftOptions?: DraftOption[];
  /** 11/19: which of draftOptions was approved. */
  chosenOption?: number | null;
  status: string;
  postedUrl: string;
  error: string;
  createdAt: string;
  updatedAt: string;
  screenshotUrl?: string;
  postedAt?: string | null;
  postingStartedAt?: string | null;
  postNote?: string;
  waitReason?: string;
  waitCheckedAt?: string | null;
  needsHandCheck?: boolean;
};

export type NotesSettings = {
  accountKey: string;
  substackUrl: string;
  youtubeChannelId: string;
  maxActionsPerDay: number | null;
  minMinutesBetween: number | null;
  jitterMinutes: number | null;
  activeStartHour: number | null;
  activeEndHour: number | null;
  timeZone: string;
  voice: string;
  topics: string[];
  avoidWords: string[];
  linkPolicy: string;
  /** Substack Notes 5/7: draft from the topics on a timer. Off until he switches it on. */
  autoTopicDrafts?: boolean;
  saved: boolean;
  updatedAt: string;
  /**
   * What the Mini found the last time it checked its Substack sign-in, written
   * hourly by workers/youtube-outreach/health.js (YouTube outreach 7/7, task
   * 86bcda6dt). A blank state means it has never checked.
   */
  browserCheck?: BrowserCheck;
};

/** "Next topic draft: about 12:30 PM", or why there is none — the plan the timer would make now. */
export type TopicPlan = {
  due: boolean;
  reason: string;
  text: string;
  nextAt: string | null;
};
export type WatchSource = {
  key: string;
  label: string;
  watched: boolean;
  /** true read fine last time, false could not be read, null never checked yet. */
  ok: boolean | null;
  reason: string;
  checkedAt: string;
  since: string;
  baselineCount: number;
};

export type WatchStatus = {
  saved: boolean;
  /** false: the database is missing the watch's column; null: cannot tell yet. */
  setUp: boolean | null;
  checkedAt: string;
  sources: WatchSource[];
  lastPass: { at?: string; drafted?: number; notDrafted?: number; waitingForRoom?: number; failed?: string[] } | null;
};

export type SignInLine = { tone: 'ok' | 'warn' | 'alarm'; state: string; text: string };

/**
 * The line at the top of the screen: is the Mini's browser signed in to
 * Substack as Dane of Earth, and when did it last look? It always says when,
 * so "never checked", "stopped checking" and "signed out" each read as what
 * they are rather than as an empty screen (CLAUDE.md landmine 17).
 */
export function signInLine(check: BrowserCheck | null | undefined, now: number = Date.now()): SignInLine {
  const checkedAt = check?.checkedAt ? Date.parse(check.checkedAt) : NaN;
  const ago = agoText(check?.checkedAt, now);
  const message = (check?.message || '').trim().replace(/\.$/, '');
  if (!check?.state || !Number.isFinite(checkedAt)) {
    return {
      tone: 'warn',
      state: 'unknown',
      text: 'Mini: has not checked its Substack sign-in yet, so nothing here says whether Substack posting would work — the posting worker on the Mini may not be running.',
    };
  }
  if (now - checkedAt > MINI_STALE_MS) {
    return {
      tone: 'warn',
      state: 'stale',
      text: `The Mini last checked its Substack sign-in ${ago}, so the posting worker may have stopped. That check said: ${message}.`,
    };
  }
  if (check.state === 'signed_in') return { tone: 'ok', state: check.state, text: `${message}, checked ${ago}.` };
  if (check.state === 'cannot_tell') return { tone: 'warn', state: check.state, text: `${message} (checked ${ago}).` };
  const since = check.signedInAt ? ` Last signed in: ${whenText(check.signedInAt)}.` : '';
  return { tone: 'alarm', state: check.state, text: `${message}. Checked ${ago}.${since}` };
}

type AppShape = {
  api?: (path: string, options?: RequestInit) => Promise<Record<string, any>>;
};

function getApi(): AppShape['api'] | null {
  const app = (window as unknown as { App?: AppShape }).App;
  return typeof app?.api === 'function' ? app.api : null;
}

/**
 * The store names fields the way the code does ("targetUrl must be…"). Say the
 * label Dane sees on this screen instead; the rest of the sentence is the
 * server's own.
 */
const FIELD_WORDS: Array<[RegExp, string]> = [
  [/\btargetUrl\b/g, 'The link'],
  [/\bideaText\b/g, 'The idea'],
  [/\bsubstackUrl\b/g, 'Substack Address'],
  [/\byoutubeChannelId\b/g, 'YouTube Channel'],
  [/\bmaxActionsPerDay\b/g, 'Most Actions per Day'],
  [/\bminMinutesBetween\b/g, 'Shortest Gap'],
  [/\bjitterMinutes\b/g, 'Random Extra'],
  [/\bactiveStartHour\b/g, 'Active from'],
  [/\bactiveEndHour\b/g, 'Active Until'],
  [/\btimeZone\b/g, 'Time Zone'],
  [/\bavoidWords\b/g, 'Words to Avoid'],
  [/\blinkPolicy\b/g, 'Links'],
  [/\btargetText\b/g, 'Their Note'],
  [/\bautoTopicDrafts\b/g, 'Draft from Topics'],
];

export function plainError(message: string): string {
  return FIELD_WORDS.reduce((text, [pattern, words]) => text.replace(pattern, words), message);
}

function errorText(err: unknown, fallback: string): string {
  return plainError(err instanceof Error && err.message ? err.message : fallback);
}

/** People paste "substack.com/@name/note/c-1" without the https://. Add it rather than refuse. */
export function withScheme(link: string): string {
  const trimmed = link.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed.replace(/^\/+/, '')}`;
}

type Option = { value: string; label: string };

export const ENGAGE_OPTIONS: Option[] = [
  { value: 'reply', label: 'Reply' },
  { value: 'restack', label: 'Restack' },
  { value: 'like', label: 'Like' },
];

export const LINK_OPTIONS: Option[] = [
  { value: 'never', label: 'Never' },
  { value: 'if_natural', label: 'Only if it fits naturally' },
  { value: 'allowed', label: 'Allowed' },
];

export const SOURCE_LABELS: Record<string, string> = {
  jotted: 'Jotted',
  topic: 'From a topic',
  new_content: 'New content',
  target: 'Someone else\'s Note',
};

export const STATUS_LABELS: Record<string, string> = {
  idea: 'Waiting to be drafted',
  draft: 'Draft waiting for approval',
  approved: 'Approved — waiting to post',
  rejected: 'Rejected',
  posting: 'Posting…',
  posted: 'Posted',
  failed: 'Failed to post',
};

/** A restack or a like has no words, so it waits for approval rather than a draft. */
export function statusLabel(item: Pick<NoteItem, 'kind' | 'status'>): string {
  if (item.status === 'idea' && (item.kind === 'restack' || item.kind === 'like')) return 'Waiting for approval';
  return STATUS_LABELS[item.status] || item.status;
}

/**
 * The words an item will post (or would have), for its Ideas / Engage row.
 * Once a Note or reply leaves `idea`, its row is the only place left on the
 * screen that can show them — an approved item leaves Approvals — so without
 * this line Dane's edit was invisible after a reload. Restacks and likes have
 * no words, so they get nothing.
 */
export function wordsLine(item: Pick<NoteItem, 'kind' | 'status' | 'draftText' | 'finalText'>): string {
  if (item.kind !== 'note' && item.kind !== 'reply') return '';
  const final = item.finalText || item.draftText;
  switch (item.status) {
    case 'draft': return item.draftText ? `Draft: ${item.draftText}` : '';
    case 'rejected': return item.draftText ? `Rejected draft: ${item.draftText}` : '';
    case 'approved':
    case 'posting':
    case 'failed': return final ? `Will post: ${final}` : '';
    case 'posted': return final ? `Posted: ${final}` : '';
    default: return '';
  }
}

export function labelFor(options: Option[], value: string): string {
  return options.find((o) => o.value === value)?.label || value || '—';
}

function shortDate(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const KIND_LABELS: Record<string, string> = {
  note: 'Note',
  reply: 'Reply',
  restack: 'Restack',
  like: 'Like',
};

/** On the Approvals tab: a drafted Note or reply, or a restack/like not yet decided. */
export function awaitsApproval(item: Pick<NoteItem, 'kind' | 'status'>): boolean {
  return item.kind === 'note' || item.kind === 'reply' ? item.status === 'draft' : item.status === 'idea';
}

/** What an item on Approvals came from, in a line. */
export function cameFrom(item: NoteItem): string {
  if (item.kind === 'note') {
    if (item.source === 'new_content') return `New content: ${item.contentTitle || item.contentUrl}`;
    return `${SOURCE_LABELS[item.source] || item.source} idea: ${item.ideaText}`;
  }
  return item.targetUrl;
}

// ── What the Mini did ──────────────────────────────────────────────────────

/** Everything the worker has taken: on the Posted tab, newest first. */
export function postedItems(items: NoteItem[]): NoteItem[] {
  const at = (i: NoteItem) => Date.parse(i.postedAt || i.postingStartedAt || i.updatedAt || '') || 0;
  return items
    .filter((i) => i.status === 'posting' || i.status === 'posted' || i.status === 'failed')
    .sort((a, b) => at(b) - at(a));
}

/** The status line on a Posted row. A `posting` row is either live work or a hand check. */
export function postedStatusText(item: Pick<NoteItem, 'kind' | 'status' | 'postedAt' | 'needsHandCheck'>): string {
  const what = KIND_LABELS[item.kind] || item.kind;
  if (item.status === 'posted') {
    const verb = item.kind === 'like' ? 'Liked' : item.kind === 'restack' ? 'Restacked' : `${what} posted`;
    return `${verb} ${whenText(item.postedAt)}`.trim();
  }
  if (item.status === 'failed') return `${what} failed`;
  if (item.needsHandCheck) return `${what}: check this one by hand — it will not be tried again`;
  return `${what}: being done now…`;
}

/** Under an approved item's status: why it has not gone out yet. */
export function waitLine(item: Pick<NoteItem, 'status' | 'waitReason' | 'waitCheckedAt'>): string {
  if (item.status !== 'approved') return '';
  if (!item.waitReason) return 'The Mini takes it at its next pass. If a limit holds it, the reason shows here.';
  const checked = whenText(item.waitCheckedAt);
  return checked ? `${item.waitReason} (checked ${checked})` : item.waitReason;
}

/** Ideas are Notes of his own; everything aimed at someone else's Note is on the Engage tab. */
export function splitItems(items: NoteItem[]): { ideas: NoteItem[]; engage: NoteItem[] } {
  return {
    ideas: items.filter((i) => i.kind === 'note'),
    engage: items.filter((i) => i.kind !== 'note'),
  };
}

// ── What is being watched ──────────────────────────────────────────────────

/** "just now", "9 minutes ago", "3 hours ago", "2 days ago". */
export function timeAgo(iso: string, now: number): string {
  const at = Date.parse(iso || '');
  if (!Number.isFinite(at)) return '';
  const minutes = Math.max(0, Math.round((now - at) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} days ago`;
}

function sourceMark(source: WatchSource): string {
  if (!source.watched) return 'off';
  if (source.ok === null) return 'not checked yet';
  return source.ok ? '✓' : '✗';
}

/**
 * The Ideas tab's watch line, and one sentence for every source that is not
 * simply working — off, unreadable, or not checked yet — so an empty Approvals
 * tab never leaves Dane guessing whether anything is looking.
 */
export function watchLines(status: WatchStatus, now: number): { summary: string; details: string[] } {
  if (!status.saved) {
    return { summary: 'Watching for new content: not yet — save the Settings tab first.', details: [] };
  }
  if (status.setUp === false) {
    return {
      summary: 'Watching for new content: not set up yet.',
      details: ['The database is missing its last step (docs/SQL/substack_notes_content_unique.sql), so nothing new is being drafted.'],
    };
  }
  const marks = status.sources.map((s) => `${s.label} ${sourceMark(s)}`).join(', ');
  const ago = timeAgo(status.checkedAt, now);
  const when = ago ? `last checked ${ago}` : 'not checked yet — the first check runs within 15 minutes';
  const details: string[] = [];
  for (const s of status.sources) {
    if (!s.watched) details.push(`${s.label}: not watched — ${s.reason}.`);
    else if (s.ok === false) details.push(`${s.label}: could not be read last time — ${s.reason}.`);
  }
  const started = status.sources.filter((s) => s.watched && s.since);
  if (started.length) {
    const counts = started.map((s) => `${s.label} ${s.baselineCount}`).join(', ');
    details.push(`Already out when watching began, so recorded as seen and not drafted: ${counts}. Use "Draft a Note for my latest piece" on Settings for an older one.`);
  }
  const waiting = Number(status.lastPass?.waitingForRoom) || 0;
  if (waiting) {
    details.push(`${waiting} new piece${waiting === 1 ? ' is' : 's are'} waiting for room under the daily maximum, and will be drafted on a later check.`);
  }
  return { summary: `Watching: ${marks} (${when})`, details };
}

/** What "Draft a Note for my latest piece" did, in a sentence. */
export function latestMessage(data: Record<string, any> | null | undefined): string {
  const latest = data?.latest;
  const item = data?.latestItem as NoteItem | null | undefined;
  const title = latest?.entry?.title || item?.contentTitle || latest?.entry?.url || 'your latest piece';
  if (latest?.status === 'draft') {
    if (item?.status === 'draft') return `A draft Note about "${title}" is waiting on the Approvals tab.`;
    const why = (data?.notDrafted || []).find((n: { url?: string }) => n.url === latest.entry?.url)?.error;
    if (item) return `A Note about "${title}" was added to Ideas, but no draft was written${why ? `: ${why}` : ''}. Click Write a draft on its row.`;
    return `No Note was made for "${title}"${data?.failed?.[0]?.error ? `: ${data.failed[0].error}` : ''}.`;
  }
  if (latest?.status === 'exists') {
    return `Your latest piece, "${title}", already has a Note${item ? ` (${statusLabel(item).toLowerCase()})` : ''}, so no second one was made.`;
  }
  const reasons = ((data?.watch?.sources || []) as WatchSource[])
    .filter((s) => !s.watched || s.ok === false)
    .map((s) => `${s.label}: ${s.reason}`);
  return `No video, article or post was found to draft from${reasons.length ? ` (${reasons.join('; ')})` : ''}.`;
}

// ── Settings form ──────────────────────────────────────────────────────────

export type SettingsForm = {
  substackUrl: string;
  youtubeChannelId: string;
  maxActionsPerDay: string;
  minMinutesBetween: string;
  jitterMinutes: string;
  activeStartHour: string;
  activeEndHour: string;
  timeZone: string;
  voice: string;
  topics: string;
  avoidWords: string;
  linkPolicy: string;
  autoTopicDrafts: boolean;
};

function numberText(value: number | null): string {
  return value === null || value === undefined ? '' : String(value);
}

export function settingsToForm(settings: NotesSettings): SettingsForm {
  return {
    substackUrl: settings.substackUrl || '',
    youtubeChannelId: settings.youtubeChannelId || '',
    maxActionsPerDay: numberText(settings.maxActionsPerDay),
    minMinutesBetween: numberText(settings.minMinutesBetween),
    jitterMinutes: numberText(settings.jitterMinutes),
    activeStartHour: numberText(settings.activeStartHour),
    activeEndHour: numberText(settings.activeEndHour),
    timeZone: settings.timeZone || '',
    voice: settings.voice || '',
    topics: (settings.topics || []).join('\n'),
    avoidWords: (settings.avoidWords || []).join('\n'),
    linkPolicy: settings.linkPolicy || 'if_natural',
    autoTopicDrafts: settings.autoTopicDrafts === true,
  };
}

/** One entry per line, blanks dropped. Topics can carry commas, so only lines split. */
export function splitLines(text: string): string[] {
  return text.split('\n').map((s) => s.trim()).filter(Boolean);
}

/**
 * The PUT body. The switch is sent only when it CHANGED from what was saved:
 * its database column is added by hand (docs/SQL/substack_notes_auto_topic_drafts.sql),
 * and until that runs, naming it would refuse every other setting too.
 */
export function settingsPatchFromForm(form: SettingsForm, saved?: Pick<NotesSettings, 'autoTopicDrafts'>): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    substackUrl: withScheme(form.substackUrl),
    youtubeChannelId: form.youtubeChannelId.trim(),
    maxActionsPerDay: form.maxActionsPerDay.trim(),
    minMinutesBetween: form.minMinutesBetween.trim(),
    jitterMinutes: form.jitterMinutes.trim(),
    activeStartHour: form.activeStartHour.trim(),
    activeEndHour: form.activeEndHour.trim(),
    timeZone: form.timeZone.trim(),
    voice: form.voice,
    topics: splitLines(form.topics),
    avoidWords: splitLines(form.avoidWords),
    linkPolicy: form.linkPolicy,
  };
  if (form.autoTopicDrafts !== (saved?.autoTopicDrafts === true)) patch.autoTopicDrafts = form.autoTopicDrafts;
  return patch;
}

// ── Small form pieces ──────────────────────────────────────────────────────

/**
 * One label/field pair on the settings grid. Every pair sits on the same two
 * tracks (_substack-notes.css) — W0 by construction, as on YouTube Outreach.
 */
function Field({ label, htmlFor, help, children }: {
  label: string;
  htmlFor: string;
  help?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="substack-notes-field">
      <label className="substack-notes-field-label" htmlFor={htmlFor}>{label}</label>
      <div className="substack-notes-field-control">
        {children}
        {help ? <p className="substack-notes-field-help">{help}</p> : null}
      </div>
    </div>
  );
}

function SettingsEditor({ settings, busy, error, onSave }: {
  settings: NotesSettings;
  busy: boolean;
  error: string;
  onSave: (form: SettingsForm, saved: NotesSettings) => void;
}): React.ReactElement {
  const [form, setForm] = useState<SettingsForm>(() => settingsToForm(settings));
  const set = <K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <form
      className="substack-notes-card substack-notes-settings"
      aria-label="Substack Notes settings"
      onSubmit={(e) => { e.preventDefault(); onSave(form, settings); }}
    >
      <p className="substack-notes-card-note">
        {settings.saved
          ? 'These settings apply to everything the Notes agent does for this account.'
          : 'Nothing has been saved for this account yet — these are the starting settings. Save to keep them.'}
      </p>
      <div className="substack-notes-form">
        <Field label="Substack Address" htmlFor="sn-substack-url" help="Your publication, for example https://daneofearth.substack.com">
          <input id="sn-substack-url" type="text" inputMode="url" placeholder="https://" value={form.substackUrl} onChange={(e) => set('substackUrl', e.target.value)} />
        </Field>
        <Field label="YouTube Channel" htmlFor="sn-youtube-channel" help="The channel id: starts with UC, 24 characters. Optional.">
          <input id="sn-youtube-channel" type="text" value={form.youtubeChannelId} onChange={(e) => set('youtubeChannelId', e.target.value)} />
        </Field>
        <Field label="Most Actions per Day" htmlFor="sn-max-per-day" help="Notes, replies, restacks and likes all count.">
          <input id="sn-max-per-day" type="number" min={0} max={50} value={form.maxActionsPerDay} onChange={(e) => set('maxActionsPerDay', e.target.value)} />
        </Field>
        <Field label="Shortest Gap (Minutes)" htmlFor="sn-min-gap" help="The least time between two actions.">
          <input id="sn-min-gap" type="number" min={0} max={1440} value={form.minMinutesBetween} onChange={(e) => set('minMinutesBetween', e.target.value)} />
        </Field>
        <Field label="Random Extra (Minutes)" htmlFor="sn-jitter" help="Up to this much is added to each gap, so actions do not arrive like clockwork.">
          <input id="sn-jitter" type="number" min={0} max={1440} value={form.jitterMinutes} onChange={(e) => set('jitterMinutes', e.target.value)} />
        </Field>
        <Field label="Active from (Hour)" htmlFor="sn-start-hour" help="0–23, on a 24-hour clock.">
          <input id="sn-start-hour" type="number" min={0} max={23} value={form.activeStartHour} onChange={(e) => set('activeStartHour', e.target.value)} />
        </Field>
        <Field label="Active Until (Hour)" htmlFor="sn-end-hour" help="1–24. Must be later than the start.">
          <input id="sn-end-hour" type="number" min={1} max={24} value={form.activeEndHour} onChange={(e) => set('activeEndHour', e.target.value)} />
        </Field>
        <Field label="Time Zone" htmlFor="sn-time-zone" help="For example America/Denver. Blank uses this project's own time zone.">
          <input id="sn-time-zone" type="text" value={form.timeZone} onChange={(e) => set('timeZone', e.target.value)} />
        </Field>
        <Field label="Extra Notes for This Channel" htmlFor="sn-voice" help="Notes are written from your canon, the same as Reddit comments. Anything here is added after it, for Substack only.">
          <textarea id="sn-voice" rows={4} value={form.voice} onChange={(e) => set('voice', e.target.value)} />
        </Field>
        <Field label="Topics" htmlFor="sn-topics" help="One per line. They appear on the Ideas tab, ready to use.">
          <textarea id="sn-topics" rows={4} value={form.topics} onChange={(e) => set('topics', e.target.value)} />
        </Field>
        <Field
          label="Draft from Topics"
          htmlFor="sn-auto-topic-drafts"
          help="Every half hour, Starcaster drafts a Note from your topics while there is room under Most Actions per Day. Your own ideas go first, and you still approve every one."
        >
          <label className="substack-notes-check">
            <input
              id="sn-auto-topic-drafts"
              type="checkbox"
              checked={form.autoTopicDrafts}
              onChange={(e) => set('autoTopicDrafts', e.target.checked)}
            />
            <span>Draft Notes Automatically</span>
          </label>
        </Field>
        <Field label="Words to Avoid" htmlFor="sn-avoid-words" help="One per line.">
          <textarea id="sn-avoid-words" rows={3} value={form.avoidWords} onChange={(e) => set('avoidWords', e.target.value)} />
        </Field>
        <Field label="Links" htmlFor="sn-link-policy" help="Whether a Note or reply may include a link to your work.">
          <select id="sn-link-policy" value={form.linkPolicy} onChange={(e) => set('linkPolicy', e.target.value)}>
            {LINK_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
      </div>
      {error ? <p className="substack-notes-error" role="alert">{error}</p> : null}
      <div className="substack-notes-actions">
        <button type="submit" className="btn btn-save" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

// ── Row editing ────────────────────────────────────────────────────────────

/** The words on a row, edited in place. Save sends them; the server answers. */
function TextEditor({ id, label, initial, busy, onSave, onCancel }: {
  id: string;
  label: string;
  initial: string;
  busy: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
}): React.ReactElement {
  const [text, setText] = useState(initial);
  return (
    <form className="substack-notes-row-editor" onSubmit={(e) => { e.preventDefault(); onSave(text); }}>
      <label className="substack-notes-sr-only" htmlFor={id}>{label}</label>
      <textarea id={id} rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="substack-notes-actions">
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-save" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

// ── One item on the Approvals tab ──────────────────────────────────────────

/** "3 Notes to choose from" — the notice after a draft is written. '' for an item with no options. */
export function optionsNotice(item: Pick<NoteItem, 'kind' | 'draftOptions'> | null | undefined): string {
  const n = keptOptions(item?.draftOptions).length;
  if (!n) return '';
  const reply = item?.kind === 'reply';
  if (n === 1) return `One ${reply ? 'reply' : 'Note'} to choose from`;
  return `${n} ${reply ? 'replies' : 'Notes'} to choose from`;
}

function ApprovalCard({ item, busy, error, onApprove, onReject, onRedraft }: {
  item: NoteItem;
  /** What this card is busy with, if anything: 'draft' (Three More) | 'approve' | 'reject' | ''. */
  busy: string;
  error: string;
  onApprove: (text?: string, option?: number) => void;
  onReject: () => void;
  onRedraft: () => void;
}): React.ReactElement {
  const hasWords = item.kind === 'note' || item.kind === 'reply';
  const [text, setText] = useState(item.draftText);
  const boxId = `sn-draft-${item.id}`;
  const kind = KIND_LABELS[item.kind] || item.kind;
  const choosing = hasWords && keptOptions(item.draftOptions).length > 0;

  return (
    <article className="substack-notes-card substack-notes-approval" data-item-id={item.id} aria-label={`${kind} waiting for approval`}>
      <h3 className="substack-notes-card-title">{kind}</h3>
      <p className="substack-notes-card-note">
        <strong>From: </strong>
        {item.kind === 'note' ? (
          <span className="substack-notes-text">{cameFrom(item)}</span>
        ) : (
          <a href={item.targetUrl} target="_blank" rel="noopener noreferrer" className="substack-notes-link">{item.targetUrl}</a>
        )}
      </p>
      {item.kind === 'reply' && item.targetText ? (
        <p className="substack-notes-card-note substack-notes-text"><strong>Their Note: </strong>{item.targetText}</p>
      ) : null}
      {choosing ? (
        <DraftChooser
          options={item.draftOptions || []}
          idPrefix={boxId}
          boxLabel={item.kind === 'reply' ? 'Your Reply' : 'Your Note'}
          busy={busy}
          error={error}
          onApprove={(words, option) => onApprove(words, option)}
          onReject={onReject}
          onMore={onRedraft}
        />
      ) : null}
      {choosing ? null : hasWords ? (
        <>
          <label className="substack-notes-add-label" htmlFor={boxId}>{kind}</label>
          <textarea id={boxId} className="substack-notes-draft-text" rows={5} value={text} onChange={(e) => setText(e.target.value)} />
          <p className="substack-notes-field-help">{`${text.trim().length} characters`}</p>
        </>
      ) : (
        <p className="substack-notes-card-note">{`No words — a ${kind.toLowerCase()} is just the click.`}</p>
      )}
      {choosing ? null : (
        <>
          {error ? <p className="substack-notes-error" role="alert">{error}</p> : null}
          <div className="substack-notes-actions">
            {hasWords ? <button type="button" className="btn" disabled={Boolean(busy)} onClick={onRedraft}>Write Another</button> : null}
            <button type="button" className="btn btn-danger" disabled={Boolean(busy)} onClick={onReject}>Reject</button>
            <button type="button" className="btn btn-save" disabled={Boolean(busy) || (hasWords && !text.trim())} onClick={() => onApprove(hasWords ? text : undefined)}>
              {busy ? 'Working…' : 'Approve'}
            </button>
          </div>
        </>
      )}
    </article>
  );
}

// ── The screen ─────────────────────────────────────────────────────────────

type Tab = 'ideas' | 'engage' | 'approvals' | 'posted' | 'settings';

function PostedRow({ item }: { item: NoteItem }): React.ReactElement {
  const handCheck = item.status === 'posting' && Boolean(item.needsHandCheck);
  const words = item.finalText || item.draftText;
  const linkLabel = item.kind === 'like' || item.kind === 'restack' ? 'Open the Note' : 'View on Substack';
  return (
    <li className={`substack-notes-posted-row is-${handCheck ? 'hand-check' : item.status}`} data-item-id={item.id}>
      {item.screenshotUrl ? (
        <a className="substack-notes-posted-shot" href={item.screenshotUrl} target="_blank" rel="noopener noreferrer">
          <img src={item.screenshotUrl} alt={`Screenshot of the ${(KIND_LABELS[item.kind] || item.kind).toLowerCase()} on Substack`} loading="lazy" />
        </a>
      ) : null}
      <div className="substack-notes-posted-body">
        <p className="substack-notes-posted-status">{postedStatusText(item)}</p>
        {words ? <p className="substack-notes-text">{words}</p> : null}
        {item.kind !== 'note' && item.targetUrl ? (
          <p className="substack-notes-card-note">
            {'On '}
            <a href={item.targetUrl} target="_blank" rel="noopener noreferrer" className="substack-notes-link">{item.targetUrl}</a>
          </p>
        ) : null}
        {item.error ? <p className="substack-notes-error">{item.error}</p> : null}
        {handCheck && !item.error ? (
          <p className="substack-notes-error">
            The Mini stopped part-way through this. Open Substack and see whether it happened before doing it again.
          </p>
        ) : null}
        {item.postNote ? <p className="substack-notes-card-note">{item.postNote}</p> : null}
        {item.postedUrl || (handCheck && item.targetUrl) ? (
          <div className="substack-notes-actions">
            <a className="btn" href={item.postedUrl || item.targetUrl} target="_blank" rel="noopener noreferrer">{linkLabel}</a>
          </div>
        ) : null}
      </div>
    </li>
  );
}

export default function SubstackNotesPanel(): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const requestSeq = useRef(0);
  // Bumped on every project switch; a write started under one project checks
  // it before showing its reply, so the old client's row never lands here.
  const projectEpoch = useRef(0);
  const [items, setItems] = useState<NoteItem[] | null>(null);
  const [settings, setSettings] = useState<NotesSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Action results go to the message strip, whose own script keeps, buries and
  // takes them back; the in-panel line is only the fallback if the strip is
  // not there, so a failure never goes silent (SC-1178).
  const say = (id: string, text: string) => { end(id); if (!stripDone(id, text)) setNotice(text); };
  const sayFailed = (id: string, text: string) => { if (!stripFailed(id, text)) setError(text); };
  // A Save says so with the small card at the top of the screen (Alphire UX 7.2).
  const saySaved = (id: string, text: string) => { if (!stripSaved(id, text)) setNotice(text); };
  const sayOutcome = (id: string, text: string, problem: boolean) => (problem ? sayFailed(id, text) : say(id, text));
  const [tab, setTab] = useState<Tab>('ideas');
  const [ideaText, setIdeaText] = useState('');
  const [noteUrl, setNoteUrl] = useState('');
  const [engageKind, setEngageKind] = useState('reply');
  const [replyText, setReplyText] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const [rowBusy, setRowBusy] = useState('');
  /** What the busy row is doing — the chooser says "Writing…" only for Three More. */
  const [rowBusyAction, setRowBusyAction] = useState('');
  const [editingId, setEditingId] = useState('');
  // Which field the open row editor writes: the idea, or the pasted text of their Note.
  const [editingField, setEditingField] = useState<'ideaText' | 'targetText'>('ideaText');
  const [editError, setEditError] = useState('');
  const [rowError, setRowError] = useState<{ id: string; message: string }>({ id: '', message: '' });
  /** The item whose Reject is asking why (Outreach wizard 12/19); null when no picker is open. */
  const [rejecting, setRejecting] = useState<NoteItem | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [topicPlan, setTopicPlan] = useState<TopicPlan | null>(null);
  const [topicPlanError, setTopicPlanError] = useState('');
  const [watch, setWatch] = useState<WatchStatus | null>(null);
  const [watchError, setWatchError] = useState('');
  const [latestBusy, setLatestBusy] = useState(false);
  const [latestNote, setLatestNote] = useState('');

  const load = useCallback(async () => {
    const api = getApi();
    if (!api) {
      setError('The admin app is still loading — try again in a moment.');
      return;
    }
    const seq = ++requestSeq.current;
    setLoading(true);
    const [list, saved, plan, watched] = await Promise.allSettled([api(ITEMS_PATH), api(SETTINGS_PATH), api(TOPIC_PLAN_PATH), api(WATCH_STATUS_PATH)]);
    if (seq !== requestSeq.current) return;
    if (plan.status === 'fulfilled') {
      setTopicPlan((plan.value?.data as TopicPlan) || null);
      setTopicPlanError('');
    } else {
      setTopicPlan(null);
      setTopicPlanError(`The next topic draft could not be worked out: ${errorText(plan.reason, 'unknown error')}`);
    }
    const problems: string[] = [];
    if (list.status === 'fulfilled') {
      setItems(Array.isArray(list.value?.data) ? (list.value.data as NoteItem[]) : []);
    } else {
      setItems(null);
      problems.push(`The ideas and Notes could not be read: ${errorText(list.reason, 'unknown error')}`);
    }
    if (saved.status === 'fulfilled') {
      setSettings((saved.value?.data as NotesSettings) || null);
    } else {
      setSettings(null);
      problems.push(`The settings could not be read: ${errorText(saved.reason, 'unknown error')}`);
    }
    // Said on the Ideas tab where the line would be, not in the page-wide error.
    if (watched.status === 'fulfilled') {
      setWatch((watched.value?.data as WatchStatus) || null);
      setWatchError('');
    } else {
      setWatch(null);
      setWatchError(`What is being watched for new content could not be read: ${errorText(watched.reason, 'unknown error')}`);
    }
    setError(problems.join(' '));
    setLoading(false);
  }, []);

  /**
   * Re-ask the server for the topic plan after anything that changes it — a
   * save, a new idea, an approval — so the line never describes a state the
   * screen has moved past.
   */
  const refreshTopicPlan = useCallback(async () => {
    const api = getApi();
    if (!api) return;
    const epoch = projectEpoch.current;
    try {
      const reply = await api(TOPIC_PLAN_PATH);
      if (epoch !== projectEpoch.current) return;
      setTopicPlan((reply?.data as TopicPlan) || null);
      setTopicPlanError('');
    } catch (err) {
      if (epoch !== projectEpoch.current) return;
      setTopicPlan(null);
      setTopicPlanError(`The next topic draft could not be worked out: ${errorText(err, 'unknown error')}`);
    }
  }, []);

  // Load each time the page is shown.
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

  // A project switch: drop the old client's rows at once and read the new one's.
  useEffect(() => {
    const onSwitch = () => {
      endAll('substack:'); // the old client's messages do not follow the switch
      requestSeq.current += 1;
      projectEpoch.current += 1;
      setItems(null);
      setSettings(null);
      setTopicPlan(null);
      setTopicPlanError('');
      setWatch(null);
      setWatchError('');
      setLatestNote('');
      setError('');
      setNotice('');
      setAddError('');
      setLoading(false);
      setEditingId('');
      setRowError({ id: '', message: '' });
      // Half-typed words belong to the old client; Add must not file them here.
      setIdeaText('');
      setNoteUrl('');
      setReplyText('');
      const page = hostRef.current?.closest('.app-page');
      if (!page || !page.classList.contains('hidden')) void load();
    };
    window.addEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    return () => window.removeEventListener(PROJECT_SWITCH_EVENT, onSwitch);
  }, [load]);

  /** POST one item; true when the server saved it. */
  const createItem = async (body: Record<string, unknown>, done: string): Promise<boolean> => {
    const api = getApi();
    if (!api) return false;
    const epoch = projectEpoch.current;
    setAdding(true);
    setAddError('');
    setNotice('');
    try {
      const reply = await api(ITEMS_PATH, { method: 'POST', body: JSON.stringify(body) });
      if (epoch !== projectEpoch.current) return false;
      const made = reply?.data as NoteItem;
      setItems((list) => [made, ...(list || [])]);
      say('substack:createItem', done);
      void refreshTopicPlan();
      return true;
    } catch (err) {
      if (epoch !== projectEpoch.current) return false;
      setAddError(`Not added: ${errorText(err, 'unknown error')}`);
      return false;
    } finally {
      setAdding(false);
    }
  };

  const addIdea = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = ideaText.trim();
    if (!text) return;
    if (await createItem({ kind: 'note', source: 'jotted', ideaText: text }, 'Idea added.')) setIdeaText('');
  };

  const addTopicIdea = (topic: string) => {
    void createItem({ kind: 'note', source: 'topic', ideaText: topic }, `Added an idea from the topic "${topic}".`);
  };

  const addEngage = async (event: React.FormEvent) => {
    event.preventDefault();
    const link = noteUrl.trim();
    if (!link) return;
    const body: Record<string, unknown> = { kind: engageKind, source: 'target', targetUrl: withScheme(link) };
    if (engageKind === 'reply' && replyText.trim()) body.ideaText = replyText.trim();
    const label = labelFor(ENGAGE_OPTIONS, engageKind);
    if (await createItem(body, `${label} added.`)) {
      setNoteUrl('');
      setReplyText('');
    }
  };

  const startEdit = (item: NoteItem, field: 'ideaText' | 'targetText') => {
    setEditError('');
    setEditingField(field);
    setEditingId(item.id);
  };

  const replaceItem = (next: NoteItem) => setItems((list) => (list || []).map((i) => (i.id === next.id ? next : i)));

  /** "Write a draft" and "Write Another": the server writes, checks and saves it, or says why not. */
  const writeDraft = async (item: NoteItem) => {
    const api = getApi();
    if (!api) return;
    const epoch = projectEpoch.current;
    setRowBusy(item.id);
    setRowBusyAction('draft');
    setRowError({ id: '', message: '' });
    setNotice('');
    end(`substack:writeDraft:${item.id}`);
    try {
      const reply = await api(`${ITEMS_PATH}/${encodeURIComponent(item.id)}/draft`, { method: 'POST', body: '{}' });
      if (epoch !== projectEpoch.current) return;
      const next = reply?.data as NoteItem;
      replaceItem(next);
      void refreshTopicPlan();
      const choices = optionsNotice(next);
      say(`substack:writeDraft:${item.id}`, choices
        ? `${choices} — on the Approvals tab, ready to pick.`
        : `A draft ${item.kind === 'reply' ? 'reply' : 'Note'} is waiting on the Approvals tab.`);
    } catch (err) {
      if (epoch !== projectEpoch.current) return;
      setRowError({ id: item.id, message: `No draft written: ${errorText(err, 'unknown error')}` });
    } finally {
      setRowBusy('');
      setRowBusyAction('');
    }
  };

  /** Approve / Reject on the Approvals tab — each answered by the server, never assumed. */
  const decide = async (item: NoteItem, action: 'approve' | 'reject', text?: string, option?: number, why?: RejectReason): Promise<boolean> => {
    const api = getApi();
    if (!api) return false;
    const epoch = projectEpoch.current;
    setRowBusy(item.id);
    setRowBusyAction(action);
    setRowError({ id: '', message: '' });
    setNotice('');
    end(`substack:decide:${item.id}`);
    try {
      const reply = await api(`${ITEMS_PATH}/${encodeURIComponent(item.id)}/${action}`, {
        method: 'POST',
        body: JSON.stringify(action === 'reject' ? why || {} : text === undefined ? {} : option === undefined ? { text } : { text, option }),
      });
      if (epoch !== projectEpoch.current) return false;
      replaceItem(reply?.data as NoteItem);
      void refreshTopicPlan();
      const feedback = (reply?.data as { feedback?: DecisionFeedback })?.feedback;
      sayOutcome(`substack:decide:${item.id}`, action === 'approve'
        ? decisionNotice('Approved. The Mini does it within its limits; the Posted tab shows when it has.', feedback)
        : rejectNotice('Rejected. It stays on its row, marked rejected.', feedback),
        action === 'approve' ? Boolean(feedback?.lessons?.error) : rejectProblem(feedback));
      return true;
    } catch (err) {
      if (epoch !== projectEpoch.current) return false;
      const said = errorText(err, 'unknown error');
      const lead = action === 'approve' ? 'Not approved' : 'Not rejected';
      // The server's rule refusal already opens "Not approved:" — do not say it twice.
      setRowError({ id: item.id, message: said.startsWith(lead) ? said : `${lead}: ${said}` });
      return false;
    } finally {
      setRowBusy('');
      setRowBusyAction('');
    }
  };

  /** Reject asks why first: the picker is the confirmation, and Cancel rejects nothing (12/19). */
  const confirmReject = async (why: RejectReason) => {
    if (!rejecting) return;
    if (await decide(rejecting, 'reject', undefined, undefined, why)) setRejecting(null);
  };

  const saveText = async (item: NoteItem, text: string) => {
    const api = getApi();
    if (!api) return;
    const epoch = projectEpoch.current;
    setRowBusy(item.id);
    setEditError('');
    try {
      const reply = await api(`${ITEMS_PATH}/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ [editingField]: text }),
      });
      if (epoch !== projectEpoch.current) return;
      replaceItem(reply?.data as NoteItem);
      setEditingId('');
      saySaved('substack:saveText', 'Saved.');
    } catch (err) {
      if (epoch !== projectEpoch.current) return;
      setEditError(`Not saved: ${errorText(err, 'unknown error')}`);
    } finally {
      setRowBusy('');
    }
  };

  const removeItem = async (item: NoteItem, what: string) => {
    const api = getApi();
    if (!api) return;
    const itemText = String(item.ideaText || item.finalText || item.draftText || item.targetText || item.contentTitle || '').trim();
    const itemName = itemText ? `"${itemText.length > 60 ? `${itemText.slice(0, 60)}…` : itemText}"` : `this ${what}`;
    if (!(await confirmDialog({ title: `Delete ${what}`, message: `Delete the ${what} ${itemName}? It cannot be brought back.`, confirmLabel: `Delete ${what}` }))) return;
    const epoch = projectEpoch.current;
    setRowBusy(item.id);
    setError('');
    end(`substack:removeItem:${item.id}`);
    try {
      await api(`${ITEMS_PATH}/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      if (epoch !== projectEpoch.current) return;
      setItems((list) => (list || []).filter((i) => i.id !== item.id));
      void refreshTopicPlan();
      if (editingId === item.id) setEditingId('');
      say(`substack:removeItem:${item.id}`, `Deleted the ${what}.`);
    } catch (err) {
      if (epoch !== projectEpoch.current) return;
      sayFailed(`substack:removeItem:${item.id}`, `The ${what} was not deleted: ${errorText(err, 'unknown error')}`);
    } finally {
      setRowBusy('');
    }
  };

  const saveSettings = async (form: SettingsForm, saved: NotesSettings) => {
    const api = getApi();
    if (!api) return;
    const epoch = projectEpoch.current;
    setSettingsBusy(true);
    setSettingsError('');
    setNotice('');
    try {
      const reply = await api(SETTINGS_PATH, { method: 'PUT', body: JSON.stringify(settingsPatchFromForm(form, saved)) });
      // Answered after a switch: these are the OLD project's settings.
      if (epoch !== projectEpoch.current) return;
      setSettings(reply.data as NotesSettings);
      saySaved('substack:saveSettings', 'Settings saved.');
      void refreshTopicPlan();
    } catch (err) {
      if (epoch !== projectEpoch.current) return;
      setSettingsError(`Not saved: ${errorText(err, 'unknown error')}`);
    } finally {
      setSettingsBusy(false);
    }
  };

  /** "Draft a Note for my latest piece": the server reads the sources now and drafts the newest. */
  const draftLatest = async () => {
    const api = getApi();
    if (!api) return;
    const epoch = projectEpoch.current;
    setLatestBusy(true);
    setLatestNote('');
    setNotice('');
    try {
      const reply = await api(WATCH_LATEST_PATH, { method: 'POST', body: '{}' });
      if (epoch !== projectEpoch.current) return;
      setLatestNote(latestMessage(reply?.data));
      void load();
    } catch (err) {
      if (epoch !== projectEpoch.current) return;
      setLatestNote(`Nothing was drafted: ${errorText(err, 'unknown error')}`);
    } finally {
      setLatestBusy(false);
    }
  };

  const switchTab = (next: Tab) => {
    setTab(next);
    setAddError('');
    setEditingId('');
    setRowError({ id: '', message: '' });
  };

  const { ideas, engage } = splitItems(items || []);
  const waiting = (items || []).filter(awaitsApproval);
  const posted = postedItems(items || []);
  const topics = settings?.topics || [];
  const watchText = watch ? watchLines(watch, Date.now()) : null;

  const tabButton = (value: Tab, label: string) => (
    <button
      type="button"
      role="tab"
      className="tab-btn"
      aria-selected={tab === value}
      onClick={() => switchTab(value)}
    >
      {label}
    </button>
  );

  // Only once the settings row has been read: before that there is nothing to
  // say, and "has never checked" would be a guess.
  const signIn = settings ? signInLine(settings.browserCheck) : null;

  return (
    <div ref={hostRef} className="substack-notes-panel">
      {signIn ? (
        <p
          className={`substack-notes-signin substack-notes-signin--${signIn.tone}`}
          data-signin-state={signIn.state}
          role={signIn.tone === 'alarm' ? 'alert' : 'status'}
        >
          {signIn.text}
        </p>
      ) : null}

      <div className="substack-notes-toolbar">
        <div className="tab-bar substack-notes-tabs" role="tablist" aria-label="Substack Notes">
          {tabButton('ideas', ideas.length ? `Ideas (${ideas.length})` : 'Ideas')}
          {tabButton('engage', engage.length ? `Engage (${engage.length})` : 'Engage')}
          {tabButton('approvals', waiting.length ? `Approvals (${waiting.length})` : 'Approvals')}
          {tabButton('posted', posted.length ? `Posted (${posted.length})` : 'Posted')}
          {tabButton('settings', 'Settings')}
        </div>
        <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      {error ? <p className="substack-notes-error" role="alert">{error}</p> : null}
      {notice ? <p className="substack-notes-notice" role="status">{notice}</p> : null}

      {tab === 'ideas' ? (
        <div className="substack-notes-tabpanel" role="tabpanel" aria-label="Ideas">
          <form className="substack-notes-add" onSubmit={addIdea}>
            <label className="substack-notes-add-label" htmlFor="sn-idea">Jot an Idea for a Note</label>
            <textarea id="sn-idea" rows={2} value={ideaText} onChange={(e) => setIdeaText(e.target.value)} />
            <button type="submit" className="btn btn-primary" disabled={adding || !ideaText.trim()}>
              {adding ? 'Adding…' : 'Add'}
            </button>
          </form>
          {addError ? <p className="substack-notes-error" role="alert">{addError}</p> : null}

          <section className="substack-notes-card substack-notes-watch" aria-label="New content">
            {watchText ? (
              <>
                <p className="substack-notes-card-note substack-notes-watch-summary">{watchText.summary}</p>
                {watchText.details.length ? (
                  <ul className="substack-notes-watch-details">
                    {watchText.details.map((line) => <li key={line}>{line}</li>)}
                  </ul>
                ) : null}
              </>
            ) : (
              <p className={watchError ? 'substack-notes-error' : 'substack-notes-card-note'} role={watchError ? 'alert' : undefined}>
                {watchError || (loading ? 'Checking what is being watched…' : 'What is being watched has not been read. Click Refresh.')}
              </p>
            )}
          </section>

          <section className="substack-notes-card substack-notes-topics" aria-label="Topics">
            <h3 className="substack-notes-card-title">Topics</h3>
            {settings && !topics.length ? (
              <p className="substack-notes-card-note">No topics yet. Add some on the Settings tab, one per line.</p>
            ) : null}
            {!settings ? <p className="substack-notes-card-note">The topics live in the settings, which have not been read.</p> : null}
            {topicPlan ? (
              <p className="substack-notes-card-note substack-notes-topic-plan" data-topic-plan={topicPlan.reason}>{topicPlan.text}</p>
            ) : null}
            {topicPlanError ? <p className="substack-notes-error" role="alert">{topicPlanError}</p> : null}
            {topics.length ? (
              <ul className="substack-notes-topic-list">
                {topics.map((topic) => (
                  <li key={topic}>
                    <span className="substack-notes-topic">{topic}</span>
                    <button type="button" className="btn" disabled={adding} onClick={() => addTopicIdea(topic)}>Use This Topic</button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          {items && !ideas.length ? (
            <p className="substack-notes-empty">No ideas yet. Type one above and click Add.</p>
          ) : null}
          {ideas.length ? (
            <div className="table-wrap substack-notes-table-wrap">
              <table className="substack-notes-table">
                <thead>
                  <tr>
                    <th scope="col">Idea</th>
                    <th scope="col">Where from</th>
                    <th scope="col">Added</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="actions-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {ideas.map((item) => {
                    const busy = rowBusy === item.id;
                    const editing = editingId === item.id;
                    return (
                      <tr key={item.id} data-item-id={item.id}>
                        <td className="substack-notes-text-cell">
                          {editing ? (
                            <>
                              <TextEditor
                                id={`sn-edit-${item.id}`}
                                label="Edit the Idea"
                                initial={item.ideaText}
                                busy={busy}
                                onSave={(text) => void saveText(item, text)}
                                onCancel={() => setEditingId('')}
                              />
                              {editError ? <p className="substack-notes-error" role="alert">{editError}</p> : null}
                            </>
                          ) : (
                            <>
                              <span className="substack-notes-text">{item.ideaText || item.contentTitle || item.contentUrl}</span>
                              {wordsLine(item) ? <span className="substack-notes-text substack-notes-words">{wordsLine(item)}</span> : null}
                            </>
                          )}
                        </td>
                        <td>{SOURCE_LABELS[item.source] || item.source}</td>
                        <td>{shortDate(item.createdAt)}</td>
                        <td>
                          {statusLabel(item)}
                          {waitLine(item) ? <span className="substack-notes-text substack-notes-wait">{waitLine(item)}</span> : null}
                        </td>
                        <td className="actions-col">
                          <div className="table-actions-row">
                            {item.status === 'idea' ? (
                              <button type="button" className="btn" disabled={busy || editing} onClick={() => void writeDraft(item)}>
                                {busy ? 'Writing…' : 'Write a Draft'}
                              </button>
                            ) : null}
                            <button type="button" className="btn" disabled={busy || editing} onClick={() => startEdit(item, 'ideaText')}>Edit</button>
                            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void removeItem(item, 'idea')}>Delete</button>
                          </div>
                          {rowError.id === item.id ? <p className="substack-notes-error" role="alert">{rowError.message}</p> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'engage' ? (
        <div className="substack-notes-tabpanel" role="tabpanel" aria-label="Engage">
          <form className="substack-notes-card substack-notes-engage-add" onSubmit={addEngage}>
            <div className="substack-notes-form">
              <Field label="Substack Note Link" htmlFor="sn-note-url" help="The address of one Note — it ends /note/c- and a number.">
                <input
                  id="sn-note-url"
                  type="text"
                  inputMode="url"
                  placeholder="https://substack.com/@name/note/c-…"
                  value={noteUrl}
                  onChange={(e) => setNoteUrl(e.target.value)}
                />
              </Field>
              <Field label="What to Do" htmlFor="sn-engage-reply">
                <div className="substack-notes-choices" role="radiogroup" aria-label="What to do">
                  {ENGAGE_OPTIONS.map((o) => (
                    <label key={o.value} className="substack-notes-choice">
                      <input
                        id={`sn-engage-${o.value}`}
                        type="radio"
                        name="sn-engage-kind"
                        value={o.value}
                        checked={engageKind === o.value}
                        onChange={() => setEngageKind(o.value)}
                      />
                      <span>{o.label}</span>
                    </label>
                  ))}
                </div>
              </Field>
              {engageKind === 'reply' ? (
                <Field label="What I Want to Say, Roughly" htmlFor="sn-reply-text" help="Optional. The agent writes the reply from this.">
                  <textarea id="sn-reply-text" rows={3} value={replyText} onChange={(e) => setReplyText(e.target.value)} />
                </Field>
              ) : null}
            </div>
            {addError ? <p className="substack-notes-error" role="alert">{addError}</p> : null}
            <div className="substack-notes-actions">
              <button type="submit" className="btn btn-primary" disabled={adding || !noteUrl.trim()}>
                {adding ? 'Adding…' : 'Add'}
              </button>
            </div>
          </form>

          {items && !engage.length ? (
            <p className="substack-notes-empty">No Notes to engage with yet. Paste a Substack Note link above.</p>
          ) : null}
          {engage.length ? (
            <div className="table-wrap substack-notes-table-wrap">
              <table className="substack-notes-table">
                <thead>
                  <tr>
                    <th scope="col">Note</th>
                    <th scope="col">Action</th>
                    <th scope="col">What to say</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="actions-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {engage.map((item) => {
                    const busy = rowBusy === item.id;
                    const editing = editingId === item.id;
                    const action = labelFor(ENGAGE_OPTIONS, item.kind);
                    return (
                      <tr key={item.id} data-item-id={item.id}>
                        <td className="substack-notes-link-cell">
                          <a href={item.targetUrl} target="_blank" rel="noopener noreferrer" className="substack-notes-link">{item.targetUrl}</a>
                        </td>
                        <td>{action}</td>
                        <td className="substack-notes-text-cell">
                          {editing ? (
                            <>
                              <TextEditor
                                id={`sn-edit-${item.id}`}
                                label={editingField === 'targetText' ? 'Their Note, Pasted' : 'What I Want to Say, Roughly'}
                                initial={editingField === 'targetText' ? item.targetText : item.ideaText}
                                busy={busy}
                                onSave={(text) => void saveText(item, text)}
                                onCancel={() => setEditingId('')}
                              />
                              {editError ? <p className="substack-notes-error" role="alert">{editError}</p> : null}
                            </>
                          ) : item.kind === 'reply' ? (
                            <>
                              <span className="substack-notes-text">{item.ideaText || 'Nothing given — the agent will decide.'}</span>
                              <span className="substack-notes-text substack-notes-their-note">
                                {item.targetText
                                  ? `Their Note: ${item.targetText}`
                                  : 'Their Note: not read yet — Write a draft reads it from Substack, or paste it.'}
                              </span>
                              {wordsLine(item) ? <span className="substack-notes-text substack-notes-words">{wordsLine(item)}</span> : null}
                            </>
                          ) : (
                            <span className="substack-notes-text">No words — a {action.toLowerCase()} is just the click.</span>
                          )}
                        </td>
                        <td>
                          {statusLabel(item)}
                          {waitLine(item) ? <span className="substack-notes-text substack-notes-wait">{waitLine(item)}</span> : null}
                        </td>
                        <td className="actions-col">
                          <div className="table-actions-row">
                            {item.kind === 'reply' && item.status === 'idea' ? (
                              <button type="button" className="btn" disabled={busy || editing} onClick={() => void writeDraft(item)}>
                                {busy ? 'Writing…' : 'Write a Draft'}
                              </button>
                            ) : null}
                            {item.kind === 'reply' ? (
                              <>
                                <button type="button" className="btn" disabled={busy || editing} onClick={() => startEdit(item, 'ideaText')}>Edit</button>
                                <button type="button" className="btn" disabled={busy || editing} onClick={() => startEdit(item, 'targetText')}>Paste Their Note</button>
                              </>
                            ) : null}
                            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void removeItem(item, action.toLowerCase())}>Delete</button>
                          </div>
                          {rowError.id === item.id ? <p className="substack-notes-error" role="alert">{rowError.message}</p> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'approvals' ? (
        <div className="substack-notes-tabpanel substack-notes-approvals" role="tabpanel" aria-label="Approvals">
          {items && !waiting.length ? (
            <p className="substack-notes-empty">Nothing waiting for approval. Click Write a draft on an idea, or add a Note to engage with.</p>
          ) : null}
          {!items ? <p className="substack-notes-empty">{loading ? 'Loading…' : 'The list has not been read, so nothing can be shown. Click Refresh.'}</p> : null}
          {waiting.map((item) => (
            <ApprovalCard
              key={`${item.id}:${item.updatedAt}`}
              item={item}
              busy={rowBusy === item.id ? rowBusyAction || 'approve' : ''}
              error={rowError.id === item.id ? rowError.message : ''}
              onApprove={(text, option) => void decide(item, 'approve', text, option)}
              onReject={() => { setRowError({ id: '', message: '' }); setRejecting(item); }}
              onRedraft={() => void writeDraft(item)}
            />
          ))}
        </div>
      ) : null}

      {tab === 'posted' ? (
        <div className="substack-notes-tabpanel substack-notes-posted" role="tabpanel" aria-label="Posted">
          {items && !posted.length ? (
            <p className="substack-notes-empty">Nothing has been posted yet. Approved Notes, replies, restacks and likes appear here once the Mini has done them.</p>
          ) : null}
          {!items ? <p className="substack-notes-empty">{loading ? 'Loading…' : 'The list has not been read, so nothing can be shown. Click Refresh.'}</p> : null}
          {posted.length ? (
            <ul className="substack-notes-posted-list">
              {posted.map((item) => <PostedRow key={item.id} item={item} />)}
            </ul>
          ) : null}
        </div>
      ) : null}

      {tab === 'settings' ? (
        <div className="substack-notes-tabpanel" role="tabpanel" aria-label="Settings">
          {settings ? (
            <SettingsEditor
              key={settings.updatedAt || 'unsaved'}
              settings={settings}
              busy={settingsBusy}
              error={settingsError}
              onSave={(form, saved) => void saveSettings(form, saved)}
            />
          ) : (
            <p className="substack-notes-empty">{loading ? 'Loading the settings…' : 'The settings have not been read, so there is nothing to edit. Click Refresh.'}</p>
          )}
          {settings ? (
            <section className="substack-notes-card substack-notes-latest" aria-label="Your latest piece">
              <h3 className="substack-notes-card-title">Your latest piece</h3>
              <p className="substack-notes-card-note">
                {settings.saved
                  ? 'New videos, articles and blog posts get a draft Note on their own. This drafts one now for the newest of them, even one from before watching began. It waits on the Approvals tab.'
                  : 'Save the settings above first — they say where your videos and articles are.'}
              </p>
              {latestNote ? <p className="substack-notes-notice" role="status">{latestNote}</p> : null}
              <div className="substack-notes-actions">
                <button type="button" className="btn" disabled={latestBusy || !settings.saved} onClick={() => void draftLatest()}>
                  {latestBusy ? 'Drafting…' : 'Draft a Note for My Latest Piece'}
                </button>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {rejecting ? (
        <ReasonPicker
          title={`Reject this ${rejecting.kind}?`}
          api={getApi()}
          busy={rowBusy === rejecting.id && rowBusyAction === 'reject'}
          error={rowError.id === rejecting.id ? rowError.message : ''}
          onCancel={() => setRejecting(null)}
          onConfirm={(why) => void confirmReject(why)}
        />
      ) : null}
    </div>
  );
}
