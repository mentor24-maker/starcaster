/**
 * Shared pieces of the activity-item screens (SC-1136, SC-1137): the types,
 * filters, messages and page helpers that Acquire › YouTube › Feed reads.
 * The CRM Activity tab that once rendered a panel from them was removed
 * (SC-1186); the activity_items data and /api/activity-items routes remain.
 */

const ITEMS_PATH = '/api/activity-items';
const TAGS_PATH = '/api/activity-tags';
const PAGE_SIZE = 50;
/** The store refuses more than this many ids in one tag change. */
export const TAG_BATCH = 500;

/** The window event public/js/projectContext.js emits on every project switch. */
export const PROJECT_SWITCH_EVENT = 'projectContext:session-changed';

export const KINDS: Array<{ value: string; label: string }> = [
  { value: 'video', label: 'Video' },
  { value: 'site', label: 'Site' },
  { value: 'bookmark', label: 'Bookmark' },
  { value: 'profile', label: 'Profile' },
];

export type ActivityTag = { id: string; tag: string };

export type ActivityItem = {
  id: string;
  kind: string;
  url: string;
  title: string;
  source: string;
  channelName?: string;
  linkedName?: string;
  linkedMissing?: boolean;
  linkedSocialContactId?: string | null;
  lastSeenAt: string | null;
  tags: ActivityTag[];
};

export type Filters = { kind: string; from: string; to: string; tag: string; q: string };

export const NO_FILTERS: Filters = { kind: '', from: '', to: '', tag: '', q: '' };

type ListReply = { items: ActivityItem[]; total: number; hasMore: boolean; notice?: string };

export type ApiFn = (path: string, options?: Record<string, unknown>) => Promise<{ data?: unknown }>;

export function getApi(): ApiFn | null {
  const app = (window as unknown as { App?: { api?: ApiFn } }).App;
  return typeof app?.api === 'function' ? app.api : null;
}

export function errorText(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return message.trim() || fallback;
}

/** The query string for one page under these filters. */
export function listQuery(filters: Filters, offset: number, tz = ''): string {
  const p = new URLSearchParams();
  p.set('limit', String(PAGE_SIZE));
  p.set('offset', String(offset));
  if (filters.kind) p.set('kind', filters.kind);
  if (filters.from) p.set('from', filters.from);
  if (filters.to) p.set('to', filters.to);
  if (filters.tag) p.set('tag', filters.tag);
  if (filters.q.trim()) p.set('q', filters.q.trim());
  if (tz) p.set('tz', tz);
  return p.toString();
}

export function isFiltered(filters: Filters): boolean {
  return Boolean(filters.kind || filters.from || filters.to || filters.tag || filters.q.trim());
}

/** Why the list is empty, naming the filter that emptied it. */
export function emptyMessage(filters: Filters, tags: ActivityTag[], serverNotice = ''): string {
  if (!isFiltered(filters)) {
    return "No activity items yet. Phoebe sends them once 'project.activity.add' is turned on.";
  }
  if (filters.tag) {
    const name = tags.find((t) => t.id === filters.tag)?.tag || filters.tag;
    const others: string[] = [];
    if (filters.kind) others.push(`of kind ${filters.kind}`);
    if (filters.q.trim()) others.push(`matching "${filters.q.trim()}"`);
    if (filters.from || filters.to) others.push('in that date range');
    return `No items tagged '${name}'${others.length ? ` ${others.join(' ')}` : ''}.`;
  }
  return serverNotice || 'No items match those filters.';
}

/** "12 of 340 items · 3 ticked" — what the header says about what is SHOWN. */
export function countLine(shown: number, total: number, ticked: number): string {
  return `${shown} of ${total} ${total === 1 ? 'item' : 'items'} · ${ticked} ticked`;
}

type TagReply = {
  tagged?: number; alreadyTagged?: number; untagged?: number;
  notFound?: string[]; unknownTags?: string[];
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a tag change did, built from the server's own counts (never from what was asked). */
export function tagResultMessage(r: TagReply, names: { add: string[]; remove: string[] }): string {
  const quoted = (list: string[]) => list.map((n) => `"${n}"`).join(', ');
  const parts: string[] = [];
  if (r.tagged) parts.push(`Tagged ${plural(r.tagged, 'item')} ${quoted(names.add)}.`);
  if (r.alreadyTagged) parts.push(`${plural(r.alreadyTagged, 'item')} already had ${quoted(names.add)}.`);
  if (r.untagged) parts.push(`Took ${quoted(names.remove)} off ${plural(r.untagged, 'item')}.`);
  if (r.unknownTags && r.unknownTags.length) {
    parts.push(`There is no tag ${quoted(r.unknownTags)}, so nothing was removed for it.`);
  }
  if (r.notFound && r.notFound.length) parts.push(`${plural(r.notFound.length, 'item')} could not be found and was left alone.`);
  if (!r.tagged && !r.alreadyTagged && !r.untagged) parts.unshift('Nothing changed.');
  return parts.join(' ');
}

/** Shown only when it and every ancestor up to the page are un-hidden (the CRM Activity tab is one of them). */
export function isShown(host: HTMLElement | null): boolean {
  for (let n: HTMLElement | null = host; n; n = n.parentElement) {
    if (n.classList.contains('hidden')) return false;
    if (n.classList.contains('app-page')) break;
  }
  return true;
}

export function ancestorsToPage(host: HTMLElement | null): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let n: HTMLElement | null = host?.parentElement || null; n; n = n.parentElement) {
    out.push(n);
    if (n.classList.contains('app-page')) break;
  }
  return out;
}

export function whenText(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

export function zone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}
