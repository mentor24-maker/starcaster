/**
 * Shared pieces Acquire › YouTube › Feed reads (SC-1136, SC-1137): the item
 * and tag types, the tag-result message and the page helpers. The CRM
 * Activity tab that once used the rest was removed (SC-1186); the
 * activity_items data and /api/activity-items routes remain.
 */

/** The store refuses more than this many ids in one tag change. */
export const TAG_BATCH = 500;

/** The window event public/js/projectContext.js emits on every project switch. */
export const PROJECT_SWITCH_EVENT = 'projectContext:session-changed';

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

export type ApiFn = (path: string, options?: Record<string, unknown>) => Promise<{ data?: unknown }>;

export function getApi(): ApiFn | null {
  const app = (window as unknown as { App?: { api?: ApiFn } }).App;
  return typeof app?.api === 'function' ? app.api : null;
}

export function errorText(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return message.trim() || fallback;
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

/** Shown only when it and every ancestor up to the page are un-hidden (an Acquire tab is one of them). */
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
