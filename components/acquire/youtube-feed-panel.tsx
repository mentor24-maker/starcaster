import React, { useCallback, useEffect, useRef, useState } from 'react';
import { done, failed } from '../admin-messages';
import {
  ActivityItem,
  ActivityTag,
  PROJECT_SWITCH_EVENT,
  TAG_BATCH,
  ancestorsToPage,
  errorText,
  getApi,
  isShown,
  tagResultMessage,
  whenText,
  zone,
} from '../activity-list/activity-list-panel';

/**
 * Acquire › YouTube › Feed — the videos Dane saved (Chrome bookmarks) and
 * watched, sitting in front of Research, Target and Extract (SC-1185).
 *
 * A React island on the frozen vanilla Acquire page, mounted into
 * #youtubeFeedRoot by react-entry.js. It reads the project's `video` activity
 * items from /api/activity-items (the store Phoebe's project.activity.add writes),
 * lets Dane tick some, and sends only the ticked ones into the processing that
 * already exists: POST /api/acquire/youtube-videos/backfill-details, the call
 * Research's "Send Selected To Target" makes. Nothing is processed on its own —
 * there are thousands of videos and each send costs a YouTube read.
 *
 * "Sent" is written only for a video the server reported as saved; a failure
 * leaves the video "new" and says why on its row.
 */

const ITEMS_PATH = '/api/activity-items';
const BACKFILL_PATH = '/api/acquire/youtube-videos/backfill-details';
const PAGE_SIZE = 50;
/** Videos per send call. Each is a full YouTube read, so a call stays well inside the server's time limit. */
export const SEND_BATCH = 3;
/** The server allows 10 of these calls a minute; one every 7 seconds stays under it. */
export const MIN_GAP_MS = 7000;
const RATE_WAIT_MS = 20000;
const RATE_RETRIES = 4;
const MESSAGE_ID = 'acquire-youtube-feed';

export type FeedView = 'bookmarked' | 'watched' | 'all';
export type FeedStatus = 'new' | 'sent' | 'skipped' | 'unavailable';
export type StatusFilter = FeedStatus | 'all';

export type FeedItem = ActivityItem & {
  videoId?: string;
  savedAt?: string | null;
  feedStatus?: FeedStatus;
};

export type FeedFilters = { view: FeedView; status: StatusFilter; tag: string; from: string; to: string; q: string };

/** Opens on what Dane saved, and hides what is already dealt with. */
export const DEFAULT_FEED_FILTERS: FeedFilters = { view: 'bookmarked', status: 'new', tag: '', from: '', to: '', q: '' };

export const VIEW_LABELS: Record<FeedView, string> = { bookmarked: 'Bookmarked', watched: 'Watched only', all: 'All' };
export const STATUS_LABELS: Record<StatusFilter, string> = {
  new: 'New', sent: 'Sent', skipped: 'Skipped', unavailable: 'Unavailable', all: 'Every status',
};

export function feedQuery(filters: FeedFilters, offset: number, tz = ''): string {
  const p = new URLSearchParams();
  p.set('kind', 'video');
  p.set('limit', String(PAGE_SIZE));
  p.set('offset', String(offset));
  p.set('feed', filters.view);
  if (filters.status !== 'all') p.set('status', filters.status);
  if (filters.tag) p.set('tag', filters.tag);
  if (filters.from) p.set('from', filters.from);
  if (filters.to) p.set('to', filters.to);
  if (filters.q.trim()) p.set('q', filters.q.trim());
  if (tz) p.set('tz', tz);
  return p.toString();
}

export function isNarrowed(filters: FeedFilters): boolean {
  return Boolean(filters.tag || filters.from || filters.to || filters.q.trim());
}

/** Why the Feed is empty, naming the filter that emptied it (landmine 17). */
export type HeldCounts = { all: number; bookmarked: number };

export type HeldStatus = 'pending' | 'failed' | 'known';

export function emptyFeedMessage(
  filters: FeedFilters, tags: ActivityTag[], serverNotice = '', held: HeldCounts | null = null, heldStatus: HeldStatus = 'known',
): string {
  // Until the counts are known, claiming "everything was sent" or "nothing was sent" would be a guess.
  const unknownHeld = (): string => (heldStatus === 'failed'
    ? 'Nothing matches this view, but what this project holds could not be read, so it is not known whether anything was sent. Reload the page to try again.'
    : 'Nothing matches this view. Checking what this project holds…');
  const phoebe = 'No videos have been sent to this project yet. Phoebe fills the Feed once she is sending bookmarks and watched videos.';
  if (heldStatus === 'known' && held && held.all === 0) return phoebe;
  if (heldStatus === 'known' && held && held.bookmarked === 0 && filters.view === 'bookmarked') {
    return 'None of this project\'s videos are bookmarked yet — only watched videos have been sent. Choose "Watched only" or "All" under Show to see them.';
  }
  if (filters.tag && !tags.some((t) => t.id === filters.tag)) return `This project has no tag '${filters.tag}'.`;
  const parts: string[] = [];
  if (filters.view === 'bookmarked') parts.push('bookmarked');
  if (filters.view === 'watched') parts.push('only watched, never bookmarked');
  if (filters.status !== 'all') parts.push(`marked ${STATUS_LABELS[filters.status].toLowerCase()}`);
  if (filters.tag) parts.push(`tagged '${tags.find((t) => t.id === filters.tag)?.tag || filters.tag}'`);
  if (filters.q.trim()) parts.push(`matching "${filters.q.trim()}"`);
  if (filters.from || filters.to) parts.push('in that date range');
  if (!parts.length) return heldStatus !== 'known' ? unknownHeld() : (serverNotice || phoebe);
  if (filters.view === 'bookmarked' && filters.status === 'new' && !isNarrowed(filters)) {
    if (heldStatus !== 'known') return unknownHeld();
    return 'No new bookmarked videos. Everything bookmarked has been sent, skipped or marked unavailable — pick "Every status" to see them, or "All" to include watched videos.';
  }
  return `No videos ${parts.join(', ')}.`;
}

export type SendOutcome = { id: string; status: FeedStatus; reason: string };

type BackfillItem = { video_url?: string; status?: string; reason?: string; error?: string; unavailable?: boolean };

/**
 * What one send call did to each of its videos, read from the server's own
 * per-video answers. A video is "sent" only when the server says it saved it
 * (updated) or already held it (skipped: already_has_details). Anything else
 * stays "new" with the reason, except a video YouTube says is gone.
 */
export function outcomesFor(batch: FeedItem[], reply: { items?: BackfillItem[] } | null): SendOutcome[] {
  const byUrl = new Map<string, BackfillItem>();
  (reply?.items || []).forEach((it) => { if (it.video_url) byUrl.set(it.video_url, it); });
  return batch.map((video) => {
    const got = byUrl.get(video.url);
    if (!got) return { id: video.id, status: 'new', reason: 'The server did not say what happened to this video.' };
    if (got.status === 'updated') return { id: video.id, status: 'sent', reason: '' };
    if (got.status === 'skipped' && got.reason === 'already_has_details') return { id: video.id, status: 'sent', reason: '' };
    if (got.unavailable) return { id: video.id, status: 'unavailable', reason: got.error || 'YouTube says this video is unavailable.' };
    return { id: video.id, status: 'new', reason: got.error || got.reason || 'The video could not be sent.' };
  });
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function isRateLimit(err: unknown): boolean {
  return /too many|rate limit|429/i.test(errorText(err, ''));
}

/** "Sending 4 of 9 — 3 sent, 1 not sent" */
export function progressLine(at: number, total: number, sent: number, notSent: number): string {
  return `Sending ${Math.min(at, total)} of ${total} — ${sent} sent${notSent ? `, ${notSent} not sent` : ''}`;
}

const sleep = (ms: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, ms); });

function say(ok: boolean, text: string) {
  if (ok) done(MESSAGE_ID, text); else failed(MESSAGE_ID, text);
}

type ListReply = { items: FeedItem[]; total: number; hasMore: boolean; notice?: string };

export default function YoutubeFeedPanel() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const seq = useRef(0);
  const epoch = useRef(0);
  const busy = useRef(false);
  const nextOffset = useRef(0);
  const itemsRef = useRef<FeedItem[]>([]);
  const heldSeq = useRef(0);
  const stopRef = useRef(false);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [notice, setNotice] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [held, setHeld] = useState<HeldCounts | null>(null);
  const [heldStatus, setHeldStatus] = useState<HeldStatus>('pending');
  const removals = useRef(0);
  const [loadingMore, setLoadingMore] = useState(false);
  // `error` is why the LIST could not be read; `actionError` is why a tag, skip or send failed.
  // They are kept apart so an old action error can never stop the next page loading.
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const writing = useRef(0);
  const deferred = useRef<{ filters: FeedFilters; offset: number } | null>(null);
  const [message, setMessage] = useState('');
  const [tags, setTags] = useState<ActivityTag[]>([]);
  const [draft, setDraft] = useState<FeedFilters>(DEFAULT_FEED_FILTERS);
  const [applied, setApplied] = useState<FeedFilters>(DEFAULT_FEED_FILTERS);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState('');
  const [bulkTag, setBulkTag] = useState('');
  const [rowTag, setRowTag] = useState<{ id: string; text: string } | null>(null);
  itemsRef.current = items;
  const appliedRef = useRef(applied);
  appliedRef.current = applied;

  const loadTags = useCallback(async () => {
    const api = getApi();
    if (!api) return;
    const mine = epoch.current;
    try {
      const reply = await api('/api/activity-tags');
      if (mine !== epoch.current) return;
      setTags(Array.isArray(reply?.data) ? (reply.data as ActivityTag[]) : []);
    } catch (err) {
      if (mine !== epoch.current) return;
      setActionError(`The tag list could not be read, so the Tag filter is empty: ${errorText(err, 'unknown error')}`);
    }
  }, []);

  /** Does this project hold any videos at all, and any bookmarked? Asked only when the list comes up empty. */
  const loadHeld = useCallback(async () => {
    const api = getApi();
    if (!api) return;
    const mine = ++heldSeq.current;
    setHeldStatus('pending');
    const count = async (view: FeedView) => {
      const q = new URLSearchParams({ kind: 'video', limit: '1', offset: '0', feed: view });
      const reply = await api(`${ITEMS_PATH}?${q.toString()}`);
      const n = (reply?.data as { total?: number } | undefined)?.total;
      if (typeof n !== 'number') throw new Error('no count');
      return n;
    };
    try {
      const all = await count('all');
      const bookmarked = all === 0 ? 0 : await count('bookmarked');
      if (mine === heldSeq.current) { setHeld({ all, bookmarked }); setHeldStatus('known'); }
    } catch {
      if (mine === heldSeq.current) { setHeld(null); setHeldStatus('failed'); }
    }
  }, []);

  const loadPage = useCallback(async (filters: FeedFilters, offset: number) => {
    const api = getApi();
    if (!api) {
      setError('The admin app is still loading — try again in a moment.');
      setLoaded(true);
      return;
    }
    const mine = ++seq.current;
    if (offset === 0) setLoaded(false); else setLoadingMore(true);
    busy.current = true;
    let removed = removals.current;
    try {
      let at = offset;
      let reply = await api(`${ITEMS_PATH}?${feedQuery(filters, at, zone())}`);
      let guard = 0;
      // Rows left the list while this page was on its way (skip, send), so its start is stale: read again from the corrected place.
      while (mine === seq.current && removed !== removals.current && guard < 20) {
        removed = removals.current;
        at = offset === 0 ? 0 : nextOffset.current;
        guard += 1;
        reply = await api(`${ITEMS_PATH}?${feedQuery(filters, at, zone())}`);
      }
      if (mine !== seq.current) return;
      // A skip or send is still saving: this page may have been read before or after it, so it
      // is not trusted. Read again from the corrected place once the write has landed.
      if (writing.current > 0) { deferred.current = { filters, offset }; return; }
      const data = (reply?.data || {}) as Partial<ListReply>;
      const page = Array.isArray(data.items) ? data.items : [];
      nextOffset.current = at + page.length;
      setItems((old) => {
        if (offset === 0) return page;
        const seen = new Set(old.map((i) => i.id));
        return [...old, ...page.filter((i) => !seen.has(i.id))];
      });
      setTotal(typeof data.total === 'number' ? data.total : page.length);
      setHasMore(Boolean(data.hasMore) && page.length > 0);
      setNotice(data.notice || '');
      setError('');
      setLoaded(true);
    } catch (err) {
      if (mine !== seq.current) return;
      setError(`The Feed could not be read: ${errorText(err, 'unknown error')}`);
      if (offset === 0) setItems([]);
      setLoaded(true);
    } finally {
      if (mine === seq.current) { busy.current = false; setLoadingMore(false); }
    }
  }, []);

  // Filters changed: start over. The text box waits for a pause in typing.
  useEffect(() => {
    if (draft.q === applied.q) { setApplied(draft); return undefined; }
    const timer = window.setTimeout(() => setApplied(draft), 300);
    return () => window.clearTimeout(timer);
  }, [draft, applied.q]);

  useEffect(() => {
    setTicked(new Set());
    if (isShown(hostRef.current)) void loadPage(applied, 0);
  }, [applied, loadPage]);

  // Read again each time the Acquire page is shown, and on a project switch.
  useEffect(() => {
    void loadTags();
    const watched = ancestorsToPage(hostRef.current);
    if (!watched.length || typeof MutationObserver === 'undefined') return undefined;
    let was = isShown(hostRef.current);
    const observer = new MutationObserver(() => {
      const now = isShown(hostRef.current);
      if (now && !was) { setTicked(new Set()); void loadPage(appliedRef.current, 0); void loadTags(); }
      was = now;
    });
    watched.forEach((n) => observer.observe(n, { attributes: true, attributeFilter: ['class'] }));
    return () => observer.disconnect();
  }, [loadPage, loadTags]);

  useEffect(() => {
    const onSwitch = () => {
      seq.current += 1; epoch.current += 1; stopRef.current = true; nextOffset.current = 0;
      setItems([]); setTags([]); setTotal(0); setHasMore(false); setNotice(''); setError('');
      setMessage(''); setActionError(''); deferred.current = null; setNotes({}); setTicked(new Set()); setProgress(''); setSending(false); setHeld(null); setHeldStatus('pending'); heldSeq.current += 1; removals.current += 1;
      setDraft(DEFAULT_FEED_FILTERS); setApplied(DEFAULT_FEED_FILTERS);
      if (isShown(hostRef.current)) { void loadPage(DEFAULT_FEED_FILTERS, 0); void loadTags(); }
    };
    window.addEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    return () => window.removeEventListener(PROJECT_SWITCH_EVENT, onSwitch);
  }, [loadPage, loadTags]);

  const more = useCallback(() => {
    if (busy.current || !hasMore) return;
    void loadPage(appliedRef.current, nextOffset.current);
  }, [hasMore, loadPage]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) more(); });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, items.length, more]);

  // Everything on screen was sent or skipped but more remain on the server: read the next page.
  useEffect(() => {
    if (loaded && items.length === 0 && hasMore && !loadingMore && !error && !busy.current) more();
  }, [loaded, items.length, hasMore, loadingMore, error, more]);

  // An empty list: find out whether the project holds any videos, so the message is true.
  useEffect(() => {
    if (loaded && items.length === 0 && !hasMore && !error) void loadHeld();
  }, [loaded, items.length, hasMore, error, loadHeld]);

  /** Write a status for these videos, and show what the server read back. */
  const writeStatus = useCallback(async (ids: string[], status: FeedStatus): Promise<boolean> => {
    const api = getApi();
    if (!api || !ids.length) return false;
    const mine = epoch.current;
    // Under way from the moment it is sent, so a page that comes back meanwhile is not trusted.
    writing.current += 1;
    try {
      const reply = await api(`${ITEMS_PATH}/feed-status`, { method: 'POST', body: JSON.stringify({ itemIds: ids, status }) });
      // The project changed while this was saving: the new project's list and total are not ours to change.
      if (mine !== epoch.current) return false;
      const result = (reply?.data || {}) as { items?: Array<{ id: string; feedStatus: FeedStatus }> };
      const back = new Map((result.items || []).map((r) => [r.id, r.feedStatus]));
      const hide = appliedRef.current.status !== 'all' && appliedRef.current.status !== status;
      // Rows leaving the list shift every later row up, so the next page starts that much earlier.
      if (hide) {
        const leaving = itemsRef.current.filter((i) => back.has(i.id)).length;
        nextOffset.current = Math.max(0, nextOffset.current - leaving);
        if (leaving) removals.current += 1;
      }
      setItems((list) => list
        .map((i) => (back.has(i.id) ? { ...i, feedStatus: back.get(i.id) } : i))
        .filter((i) => !(hide && back.has(i.id))));
      if (hide) setTotal((n) => Math.max(0, n - back.size));
      setTicked((old) => { const next = new Set(old); ids.forEach((id) => next.delete(id)); return next; });
      return back.size === ids.length;
    } finally {
      writing.current -= 1;
      if (writing.current === 0 && deferred.current) {
        const again = deferred.current;
        deferred.current = null;
        void loadPage(again.filters, again.offset === 0 ? 0 : nextOffset.current);
      }
    }
  }, [loadPage]);

  const skip = async (ids: string[], status: 'skipped' | 'new') => {
    const mine = epoch.current;
    setActionError('');
    // Skipping only touches videos that are New: a Sent video must not become Skipped.
    let todo = ids;
    let left = 0;
    if (status === 'skipped') {
      const isNew = new Set(itemsRef.current.filter((i) => (i.feedStatus || 'new') === 'new').map((i) => i.id));
      todo = ids.filter((id) => isNew.has(id));
      left = ids.length - todo.length;
    }
    if (!todo.length) {
      setMessage(left ? `Nothing skipped: ${left === 1 ? 'that video is' : `those ${left} videos are`} not New, so ${left === 1 ? 'it was' : 'they were'} left alone.` : '');
      return;
    }
    try {
      let all = true;
      // The server takes up to TAG_BATCH videos a call.
      for (const part of chunk(todo, TAG_BATCH)) {
        const ok = await writeStatus(part, status);
        if (mine !== epoch.current) return;
        all = all && ok;
      }
      const n = todo.length;
      const noun = n === 1 ? 'video' : 'videos';
      const leftNote = left ? ` ${left} not New ${left === 1 ? 'was' : 'were'} left alone.` : '';
      if (all) setMessage((status === 'skipped' ? `Skipped ${n} ${noun}. Choose "Skipped" under Status to find ${n === 1 ? 'it' : 'them'} and undo.` : `Put ${n} ${noun} back in New.`) + leftNote);
      else setActionError('Some of those videos could not be found, so they were left as they were.');
    } catch (err) {
      if (mine !== epoch.current) return;
      setActionError(`The change did not save, so nothing was changed: ${errorText(err, 'unknown error')}`);
    }
  };

  const sendTicked = async () => {
    const api = getApi();
    const chosen = items.filter((i) => ticked.has(i.id));
    if (!api) { setActionError('The admin app is still loading — try again in a moment.'); return; }
    if (!chosen.length) { setMessage('Tick at least one video first.'); return; }
    const mine = epoch.current;
    stopRef.current = false;
    setSending(true); setActionError(''); setMessage(''); setNotes({});
    let sent = 0;
    let notSent = 0;
    let gone = 0;
    let gap = 0;
    const batches = chunk(chosen, SEND_BATCH);
    let at = 0;
    try {
      for (const batch of batches) {
        if (stopRef.current || mine !== epoch.current) break;
        setProgress(progressLine(at + 1, chosen.length, sent, notSent));
        const wait = gap - Date.now();
        if (wait > 0) await sleep(wait);
        // The wait is long enough for a project switch or a Stop: look again before anything is sent.
        if (mine !== epoch.current) return;
        if (stopRef.current) break;
        gap = Date.now() + MIN_GAP_MS;
        let reply: { items?: BackfillItem[] } | null = null;
        let why = '';
        for (let attempt = 0; attempt <= RATE_RETRIES; attempt += 1) {
          try {
            const res = await api(BACKFILL_PATH, {
              method: 'POST',
              body: JSON.stringify({
                video_urls: batch.map((v) => v.url),
                items: batch.map((v) => ({ video_url: v.url, title: v.title, channel_name: v.channelName || '' })),
                limit: batch.length, delay_ms: 500, force: false, report_unavailable: true,
              }),
            });
            const data = (res?.data || res) as { items?: BackfillItem[] };
            reply = data;
            why = '';
            break;
          } catch (err) {
            why = errorText(err, 'The send failed.');
            if (!isRateLimit(err) || attempt === RATE_RETRIES) break;
            setProgress(`Waiting for YouTube's limit of 10 sends a minute… ${progressLine(at + 1, chosen.length, sent, notSent)}`);
            await sleep(RATE_WAIT_MS);
            if (mine !== epoch.current) return;
            if (stopRef.current) break;
            gap = Date.now() + MIN_GAP_MS;
          }
        }
        if (mine !== epoch.current) return;
        const outcomes: SendOutcome[] = reply
          ? outcomesFor(batch, reply)
          : batch.map((v) => ({ id: v.id, status: 'new' as FeedStatus, reason: `Not sent: ${why}` }));
        const toSent = outcomes.filter((o) => o.status === 'sent').map((o) => o.id);
        const toGone = outcomes.filter((o) => o.status === 'unavailable').map((o) => o.id);
        try {
          if (toSent.length) await writeStatus(toSent, 'sent');
          if (toGone.length) await writeStatus(toGone, 'unavailable');
        } catch (err) {
          // The videos ARE in Target; only the Feed's mark failed. Say so rather than showing them as unsent.
          outcomes.forEach((o) => {
            if (o.status === 'sent') o.reason = `In Target, but the Feed could not mark it: ${errorText(err, 'unknown error')}`;
            else if (o.status === 'unavailable') o.reason = `YouTube says this video is gone, but the Feed could not mark it: ${errorText(err, 'unknown error')}`;
          });
        }
        const bad = outcomes.filter((o) => o.status === 'new' || o.reason);
        sent += toSent.length;
        notSent += outcomes.filter((o) => o.status === 'new').length;
        gone += toGone.length;
        if (bad.length) setNotes((old) => ({ ...old, ...Object.fromEntries(bad.map((o) => [o.id, o.reason])) }));
        at += batch.length;
      }
    } finally {
      if (mine === epoch.current) { setSending(false); setProgress(''); }
    }
    if (mine !== epoch.current) return;
    const stopped = stopRef.current && at < chosen.length;
    const text = `${stopped ? `Stopped after ${at} of ${chosen.length}. ` : ''}${sent} sent to Target${gone ? `, ${gone} marked unavailable because YouTube says ${gone === 1 ? 'it is' : 'they are'} gone (choose "Unavailable" under Status to see ${gone === 1 ? 'it' : 'them'})` : ''}${notSent ? `, ${notSent} not sent (the reason is on each row)` : ''}.`;
    setMessage(text);
    say(notSent === 0, text);
    // The Target table is the vanilla page's: ask it to read again, so the new videos show without a reload.
    const youtube = (window as unknown as { App?: { youtube?: { refresh?: () => unknown } } }).App?.youtube;
    try { await youtube?.refresh?.(); } catch { /* Target refreshes next time it is opened */ }
  };

  const changeTags = async (ids: string[], add: string[], remove: string[]) => {
    const api = getApi();
    if (!api || !ids.length) return;
    const mine = epoch.current;
    setActionError(''); setMessage('');
    let doneSome = false;
    try {
      const byId = new Map<string, ActivityTag[]>();
      const total: Parameters<typeof tagResultMessage>[0] = {};
      for (const part of chunk(ids, TAG_BATCH)) {
        const reply = await api(`${ITEMS_PATH}/tags`, { method: 'POST', body: JSON.stringify({ itemIds: part, add, remove }) });
        if (mine !== epoch.current) return;
        doneSome = true;
        const result = (reply?.data || {}) as typeof total & { items?: Array<{ id: string; tags: ActivityTag[] }> };
        (result.items || []).forEach((r) => byId.set(r.id, r.tags));
        total.tagged = (total.tagged || 0) + (result.tagged || 0);
        total.alreadyTagged = (total.alreadyTagged || 0) + (result.alreadyTagged || 0);
        total.untagged = (total.untagged || 0) + (result.untagged || 0);
        total.notFound = [...(total.notFound || []), ...(result.notFound || [])];
        total.unknownTags = Array.from(new Set([...(total.unknownTags || []), ...(result.unknownTags || [])]));
      }
      // Untagging the tag this list is filtered by takes those videos out of the list, so every
      // later row moves up: the next page starts that much earlier, or it would skip videos.
      const filterTag = appliedRef.current.tag;
      const dropped = new Set<string>();
      if (filterTag && remove.includes(filterTag)) {
        byId.forEach((list, id) => { if (!list.some((t) => t.id === filterTag)) dropped.add(id); });
      }
      const leaving = itemsRef.current.filter((i) => dropped.has(i.id)).length;
      if (leaving) {
        nextOffset.current = Math.max(0, nextOffset.current - leaving);
        removals.current += 1;
        setTotal((n) => Math.max(0, n - leaving));
      }
      setItems((list) => list
        .map((i) => (byId.has(i.id) ? { ...i, tags: byId.get(i.id) || [] } : i))
        .filter((i) => !dropped.has(i.id)));
      setMessage(tagResultMessage(total, { add, remove: remove.map((r) => tags.find((t) => t.id === r)?.tag || r) }));
      void loadTags();
    } catch (err) {
      if (mine === epoch.current) {
        setActionError(doneSome
          ? `Some of the tag change saved and then it stopped, so only some videos were changed: ${errorText(err, 'unknown error')}. Reload the list to see which.`
          : `The tag change did not save, so nothing was changed: ${errorText(err, 'unknown error')}`);
        if (doneSome) void loadPage(appliedRef.current, 0);
      }
    }
  };

  const tickedIds = items.filter((i) => ticked.has(i.id)).map((i) => i.id);
  const allTicked = items.length > 0 && tickedIds.length === items.length;
  const toggle = (id: string) => setTicked((old) => {
    const next = new Set(old);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const applyBulkTag = (mode: 'add' | 'remove') => {
    const name = bulkTag.trim();
    if (!name) { setMessage('Type a tag first (or pick one from the list).'); return; }
    if (!tickedIds.length) { setMessage('Tick at least one video first.'); return; }
    void changeTags(tickedIds, mode === 'add' ? [name] : [], mode === 'remove' ? [name] : []);
    setBulkTag('');
  };
  const submitRowTag = (id: string) => {
    const name = (rowTag?.text || '').trim();
    setRowTag(null);
    if (name) void changeTags([id], [name], []);
  };

  const narrowed = applied.view !== DEFAULT_FEED_FILTERS.view || applied.status !== DEFAULT_FEED_FILTERS.status || isNarrowed(applied);

  return (
    <div className="activity-list-panel youtube-feed-panel" ref={hostRef}>
      <p className="muted">
        Videos you bookmarked or watched. Tick the ones worth processing and send them to Target; nothing is sent on its own.
      </p>
      <div className="activity-list-filters">
        <label>Show <select aria-label="Show" value={draft.view} onChange={(e) => setDraft({ ...draft, view: e.target.value as FeedView })}>
          {(Object.keys(VIEW_LABELS) as FeedView[]).map((v) => <option key={v} value={v}>{VIEW_LABELS[v]}</option>)}
        </select></label>
        <label>Status <select aria-label="Status" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as StatusFilter })}>
          {(Object.keys(STATUS_LABELS) as StatusFilter[]).map((v) => <option key={v} value={v}>{STATUS_LABELS[v]}</option>)}
        </select></label>
        <select aria-label="Tag" value={draft.tag} onChange={(e) => setDraft({ ...draft, tag: e.target.value })}>
          <option value="">All tags</option>
          {tags.map((t) => <option key={t.id} value={t.id}>{t.tag}</option>)}
        </select>
        <label>From <input type="date" aria-label="From date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></label>
        <label>To <input type="date" aria-label="To date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></label>
        <label>Search <input type="search" aria-label="Search title or address" placeholder="Title or address" value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} /></label>
        {narrowed ? <button type="button" className="btn" onClick={() => setDraft(DEFAULT_FEED_FILTERS)}>Reset Filters</button> : null}
        <strong className="activity-list-count" data-testid="feed-count">
          {`${items.length} of ${total} ${total === 1 ? 'video' : 'videos'} · ${tickedIds.length} ticked`}
        </strong>
      </div>

      <div className="activity-list-bulk">
        <label>
          <input type="checkbox" aria-label="Tick all videos shown" checked={allTicked} disabled={sending}
            onChange={() => setTicked(allTicked ? new Set() : new Set(items.map((i) => i.id)))} />{' '}
          Tick All Shown
        </label>
        <button type="button" className="btn btn-primary" disabled={sending || !tickedIds.length} onClick={() => void sendTicked()}>
          Send Selected to Target
        </button>
        <button type="button" className="btn" disabled={sending || !tickedIds.length} onClick={() => void skip(tickedIds, 'skipped')}>Skip Selected</button>
        <label>Tag <input type="text" list="youtubeFeedTagChoices" aria-label="Tag for ticked videos" placeholder="New names are created"
          value={bulkTag} onChange={(e) => setBulkTag(e.target.value)} /></label>
        <datalist id="youtubeFeedTagChoices">{tags.map((t) => <option key={t.id} value={t.tag} />)}</datalist>
        <button type="button" className="btn" onClick={() => applyBulkTag('add')}>Tag Ticked</button>
        <button type="button" className="btn" onClick={() => applyBulkTag('remove')}>Untag Ticked</button>
      </div>

      {sending ? (
        <p className="activity-list-notice" role="status" data-testid="feed-progress">
          {progress}{' '}
          <button type="button" className="btn btn-sm" onClick={() => { stopRef.current = true; }}>Stop After This Batch</button>
        </p>
      ) : null}
      {actionError ? <p className="activity-list-error" role="alert">{actionError}</p> : null}
      {error ? <p className="activity-list-error" role="alert">{error}</p> : null}
      {message ? <p className="activity-list-notice" role="status">{message}</p> : null}

      {!loaded ? (
        <p className="activity-list-empty">Loading the Feed…</p>
      ) : items.length === 0 && hasMore && !error ? (
        <p className="activity-list-empty">Loading the next videos…</p>
      ) : items.length === 0 && hasMore ? (
        <p className="activity-list-empty"><button type="button" className="btn" onClick={() => void loadPage(appliedRef.current, nextOffset.current)}>Try Again</button></p>
      ) : items.length === 0 ? (
        error ? <p className="activity-list-empty"><button type="button" className="btn" onClick={() => void loadPage(appliedRef.current, 0)}>Try Again</button></p> : <p className="activity-list-empty" data-testid="feed-empty">{emptyFeedMessage(applied, tags, notice, held, heldStatus)}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th></th><th>Video</th><th>Saved</th><th>Status</th><th>Tags</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const label = item.title || item.url;
                const status = item.feedStatus || 'new';
                return (
                  <tr key={item.id}>
                    <td>
                      <input type="checkbox" aria-label={`Tick ${label}`} checked={ticked.has(item.id)} disabled={sending} onChange={() => toggle(item.id)} />
                    </td>
                    <td className="activity-list-title">
                      <a href={item.url} target="_blank" rel="noopener noreferrer">{label}</a>
                      {item.channelName ? <span className="meta"> · {item.channelName}</span> : null}
                    </td>
                    <td>{item.savedAt ? whenText(item.savedAt) : `Watched ${whenText(item.lastSeenAt)}`}</td>
                    <td>
                      <span data-testid={`feed-status-${item.id}`}>{STATUS_LABELS[status]}</span>
                      {notes[item.id] ? <div className="activity-list-error" role="note">{notes[item.id]}</div> : null}
                    </td>
                    <td className="activity-list-tags">
                      {item.tags.map((t) => (
                        <span className="activity-list-chip" key={t.id}>
                          {t.tag}
                          <button type="button" className="btn tiny-btn icon-btn" aria-label={`Remove tag ${t.tag} from ${label}`}
                            onClick={() => void changeTags([item.id], [], [t.id])}>×</button>
                        </span>
                      ))}
                      {rowTag?.id === item.id ? (
                        <input type="text" list="youtubeFeedTagChoices" aria-label={`New tag for ${label}`} autoFocus value={rowTag.text}
                          onChange={(e) => setRowTag({ id: item.id, text: e.target.value })}
                          onBlur={() => submitRowTag(item.id)}
                          onKeyDown={(e) => { if (e.key === 'Enter') submitRowTag(item.id); if (e.key === 'Escape') setRowTag(null); }} />
                      ) : (
                        <button type="button" className="btn tiny-btn activity-list-add" aria-label={`Add a tag to ${label}`}
                          onClick={() => setRowTag({ id: item.id, text: '' })}>+ Tag</button>
                      )}
                    </td>
                    <td>
                      {status === 'skipped' || status === 'unavailable' ? (
                        <button type="button" className="btn btn-sm" disabled={sending} onClick={() => void skip([item.id], 'new')}>
                          {status === 'skipped' ? 'Undo Skip' : 'Put Back in New'}
                        </button>
                      ) : status === 'new' ? (
                        <button type="button" className="btn btn-sm" disabled={sending} aria-label={`Skip ${label}`} onClick={() => void skip([item.id], 'skipped')}>Skip</button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {hasMore ? <div ref={sentinelRef} className="activity-list-sentinel" data-testid="feed-sentinel" /> : null}
          {hasMore ? (
            <button type="button" className="btn" disabled={loadingMore} onClick={more}>{loadingMore ? 'Loading…' : 'Load More'}</button>
          ) : (
            <p className="activity-list-empty">{narrowed ? 'End of the matching videos.' : 'End of the Feed.'}</p>
          )}
        </div>
      )}
    </div>
  );
}
