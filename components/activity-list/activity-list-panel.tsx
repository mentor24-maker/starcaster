import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * CRM › Activity list — the videos, sites, bookmarks and flagged profiles a
 * project keeps for its own outreach, with tags (SC-1136, slice 4 of SC-1133).
 * A React island mounted into #activityListReactRoot by react-entry.js. Data:
 * /api/activity-items and /api/activity-tags (routes/activityItems.js over
 * lib/activityItemsStore.js).
 *
 * The list loads a page at a time and fetches the next one as the bottom comes
 * into view (a "Load more" button does the same, for a browser that cannot
 * watch scrolling). A tag change is saved at once and the row shows what the
 * server read back, never what was typed. Empty is always explained
 * (CLAUDE.md landmine 17).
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

export default function ActivityListPanel() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const seq = useRef(0);
  const epoch = useRef(0);
  const busy = useRef(false);
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [notice, setNotice] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [tagError, setTagError] = useState('');
  const tagSeq = useRef(0);
  const nextOffset = useRef(0);
  const [pageReads, setPageReads] = useState(0);
  const [message, setMessage] = useState('');
  const [tags, setTags] = useState<ActivityTag[]>([]);
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [applied, setApplied] = useState<Filters>(NO_FILTERS);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [bulkTag, setBulkTag] = useState('');
  const [rowTag, setRowTag] = useState<{ id: string; text: string } | null>(null);

  const loadTags = useCallback(async () => {
    const api = getApi();
    if (!api) {
      setTagError('The admin app is still loading, so the Tag filter is empty. Try again in a moment.');
      return;
    }
    const mine = ++tagSeq.current;
    try {
      const reply = await api(TAGS_PATH);
      if (mine !== tagSeq.current) return;
      setTags(Array.isArray(reply?.data) ? (reply.data as ActivityTag[]) : []);
      setTagError('');
    } catch (err) {
      if (mine !== tagSeq.current) return;
      setTagError(`The tag list could not be read, so the Tag filter is empty: ${errorText(err, 'unknown error')}`);
    }
  }, []);

  /** Read one page. `offset` 0 starts the list over; anything else appends. */
  const loadPage = useCallback(async (filters: Filters, offset: number) => {
    const api = getApi();
    if (!api) {
      setError('The admin app is still loading — try again in a moment.');
      setLoaded(true);
      return;
    }
    const mine = ++seq.current;
    if (offset === 0) setLoaded(false);
    else setLoadingMore(true);
    busy.current = true;
    try {
      const reply = await api(`${ITEMS_PATH}?${listQuery(filters, offset, zone())}`);
      if (mine !== seq.current) return;
      const data = (reply?.data || {}) as Partial<ListReply>;
      const page = Array.isArray(data.items) ? data.items : [];
      nextOffset.current = offset + page.length;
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
      setPageReads((n) => n + 1);
    } catch (err) {
      if (mine !== seq.current) return;
      setError(`The activity list could not be read: ${errorText(err, 'unknown error')}`);
      if (offset === 0) setItems([]);
      setLoaded(true);
    } finally {
      if (mine === seq.current) {
        busy.current = false;
        setLoadingMore(false);
      }
    }
  }, []);

  const appliedRef = useRef(applied);
  appliedRef.current = applied;

  const reload = useCallback(() => {
    setTicked(new Set());
    void loadPage(appliedRef.current, 0);
    void loadTags();
  }, [loadPage, loadTags]);

  // Filters changed: start the list over. The text box waits for a pause in typing.
  useEffect(() => {
    if (draft.q === applied.q) {
      setApplied(draft);
      return undefined;
    }
    const timer = window.setTimeout(() => setApplied(draft), 300);
    return () => window.clearTimeout(timer);
  }, [draft, applied.q]);

  useEffect(() => {
    setTicked(new Set());
    if (isShown(hostRef.current)) void loadPage(applied, 0);
  }, [applied, loadPage]);

  // Read again each time the CRM page is shown.
  useEffect(() => {
    const watched = ancestorsToPage(hostRef.current);
    const visible = () => isShown(hostRef.current);
    void loadTags();
    if (!watched.length || typeof MutationObserver === 'undefined') return undefined;
    let was = visible();
    const observer = new MutationObserver(() => {
      const now = visible();
      if (now && !was) reload();
      was = now;
    });
    watched.forEach((n) => observer.observe(n, { attributes: true, attributeFilter: ['class'] }));
    return () => observer.disconnect();
  }, [loadTags, reload]);

  // A project switch: drop the old project's items at once, read the new one's.
  useEffect(() => {
    const onSwitch = () => {
      seq.current += 1;
      epoch.current += 1;
      tagSeq.current += 1;
      nextOffset.current = 0;
      setTagError('');
      setItems([]);
      setTags([]);
      setTotal(0);
      setHasMore(false);
      setNotice('');
      setError('');
      setMessage('');
      setTicked(new Set());
      setDraft(NO_FILTERS);
      setApplied(NO_FILTERS);
      if (isShown(hostRef.current)) {
        void loadPage(NO_FILTERS, 0);
        void loadTags();
      }
    };
    window.addEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    return () => window.removeEventListener(PROJECT_SWITCH_EVENT, onSwitch);
  }, [loadPage, loadTags]);

  const more = useCallback(() => {
    if (busy.current || !hasMore) return;
    void loadPage(appliedRef.current, nextOffset.current);
  }, [hasMore, loadPage]);

  // Scrolling to the bottom loads the next page.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) more();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, items.length, pageReads, more]);

  const changeTags = async (ids: string[], add: string[], remove: string[]): Promise<boolean> => {
    const api = getApi();
    if (!api || !ids.length) return false;
    const mine = epoch.current;
    setError('');
    setMessage('');
    try {
      const total: TagReply = { tagged: 0, alreadyTagged: 0, untagged: 0, notFound: [], unknownTags: [] };
      const byId = new Map<string, ActivityTag[]>();
      for (let at = 0; at < ids.length; at += TAG_BATCH) {
        const reply = await api(`${ITEMS_PATH}/tags`, {
          method: 'POST',
          body: JSON.stringify({ itemIds: ids.slice(at, at + TAG_BATCH), add, remove }),
        });
        if (mine !== epoch.current) return false;
        const result = (reply?.data || {}) as TagReply & { items?: Array<{ id: string; tags: ActivityTag[] }> };
        (result.items || []).forEach((s) => byId.set(s.id, s.tags));
        total.tagged = (total.tagged || 0) + (result.tagged || 0);
        total.alreadyTagged = (total.alreadyTagged || 0) + (result.alreadyTagged || 0);
        total.untagged = (total.untagged || 0) + (result.untagged || 0);
        total.notFound = [...(total.notFound || []), ...(result.notFound || [])];
        total.unknownTags = Array.from(new Set([...(total.unknownTags || []), ...(result.unknownTags || [])]));
      }
      setItems((list) => list.map((i) => (byId.has(i.id) ? { ...i, tags: byId.get(i.id) || [] } : i)));
      setMessage(tagResultMessage(total, {
        add,
        remove: remove.map((r) => tags.find((t) => t.id === r)?.tag || r),
      }));
      void loadTags();
      // Filtered by a tag: rows may have just left the filter, so the offsets we hold are stale. Start over.
      if (appliedRef.current.tag) {
        setTicked(new Set());
        void loadPage(appliedRef.current, 0);
      }
      return true;
    } catch (err) {
      if (mine !== epoch.current) return false;
      setError(`The tag change did not save, so nothing was changed: ${errorText(err, 'unknown error')}`);
      return false;
    }
  };

  const tickedIds = items.filter((i) => ticked.has(i.id)).map((i) => i.id);
  const allTicked = items.length > 0 && tickedIds.length === items.length;

  const toggle = (id: string) => setTicked((old) => {
    const next = new Set(old);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const applyBulk = (mode: 'add' | 'remove') => {
    const name = bulkTag.trim();
    if (!name) {
      setMessage('Type a tag first (or pick one from the list).');
      return;
    }
    if (!tickedIds.length) {
      setMessage('Tick at least one row first.');
      return;
    }
    void changeTags(tickedIds, mode === 'add' ? [name] : [], mode === 'remove' ? [name] : []).then((ok) => {
      if (ok) setBulkTag('');
    });
  };

  const submitRowTag = (id: string) => {
    const name = (rowTag?.text || '').trim();
    setRowTag(null);
    if (name) void changeTags([id], [name], []);
  };

  const filtered = isFiltered(applied);

  return (
    <div className="activity-list-panel" ref={hostRef}>
      <div className="activity-list-filters">
        <select aria-label="Kind" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>
          <option value="">All kinds</option>
          {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
        <select aria-label="Tag" value={draft.tag} onChange={(e) => setDraft({ ...draft, tag: e.target.value })}>
          <option value="">All tags</option>
          {tags.map((t) => <option key={t.id} value={t.id}>{t.tag}</option>)}
        </select>
        <label>From <input type="date" aria-label="From date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></label>
        <label>To <input type="date" aria-label="To date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></label>
        <label>Search <input
          type="search"
          aria-label="Search title or address"
          placeholder="Title or address"
          value={draft.q}
          onChange={(e) => setDraft({ ...draft, q: e.target.value })}
        /></label>
        {isFiltered(draft) ? <button type="button" className="btn" onClick={() => setDraft(NO_FILTERS)}>Clear Filters</button> : null}
        <strong className="activity-list-count" data-testid="activity-count">{countLine(items.length, total, tickedIds.length)}</strong>
      </div>

      <div className="activity-list-bulk">
        <label>
          <input
            type="checkbox"
            aria-label="Tick all rows shown"
            checked={allTicked}
            onChange={() => setTicked(allTicked ? new Set() : new Set(items.map((i) => i.id)))}
          />{' '}
          Tick All Shown
        </label>
        <label>Tag <input
          type="text"
          list="activityTagChoices"
          aria-label="Tag for ticked rows"
          placeholder="New names are created"
          value={bulkTag}
          onChange={(e) => setBulkTag(e.target.value)}
        /></label>
        <datalist id="activityTagChoices">{tags.map((t) => <option key={t.id} value={t.tag} />)}</datalist>
        <button type="button" className="btn" onClick={() => applyBulk('add')}>Tag Ticked</button>
        <button type="button" className="btn" onClick={() => applyBulk('remove')}>Untag Ticked</button>
      </div>

      {error ? <p className="activity-list-error" role="alert">{error}</p> : null}
      {tagError ? <p className="activity-list-error" role="alert">{tagError}</p> : null}
      {message ? <p className="activity-list-notice" role="status">{message}</p> : null}

      {!loaded ? (
        <p className="activity-list-empty">Loading the activity list…</p>
      ) : items.length === 0 ? (
        error ? null : <p className="activity-list-empty">{emptyMessage(applied, tags, notice)}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th></th><th>Kind</th><th>Title</th><th>Source</th><th>Date seen</th><th>Tags</th></tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Tick ${item.title || item.url}`}
                      checked={ticked.has(item.id)}
                      onChange={() => toggle(item.id)}
                    />
                  </td>
                  <td>{item.kind}</td>
                  <td className="activity-list-title">
                    <a href={item.url} target="_blank" rel="noopener noreferrer">{item.linkedName || item.title || item.url}</a>
                    {item.linkedSocialContactId ? <span className="meta"> · linked to {item.linkedMissing ? 'a person no longer in your DM list' : 'a person in your DM list'}</span> : null}
                    {item.channelName ? <span className="meta"> · {item.channelName}</span> : null}
                  </td>
                  <td>{item.source}</td>
                  <td>{whenText(item.lastSeenAt)}</td>
                  <td className="activity-list-tags">
                    {item.tags.map((t) => (
                      <span className="activity-list-chip" key={t.id}>
                        {t.tag}
                        <button
                          type="button"
                          className="btn tiny-btn icon-btn"
                          aria-label={`Remove tag ${t.tag} from ${item.title || item.url}`}
                          onClick={() => void changeTags([item.id], [], [t.id])}
                        >×</button>
                      </span>
                    ))}
                    {rowTag?.id === item.id ? (
                      <input
                        type="text"
                        list="activityTagChoices"
                        aria-label={`New tag for ${item.title || item.url}`}
                        autoFocus
                        value={rowTag.text}
                        onChange={(e) => setRowTag({ id: item.id, text: e.target.value })}
                        onBlur={() => submitRowTag(item.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') submitRowTag(item.id);
                          if (e.key === 'Escape') setRowTag(null);
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className="btn tiny-btn activity-list-add"
                        aria-label={`Add a tag to ${item.title || item.url}`}
                        onClick={() => setRowTag({ id: item.id, text: '' })}
                      >+ Tag</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {hasMore ? <div ref={sentinelRef} className="activity-list-sentinel" data-testid="activity-sentinel" /> : null}
          {hasMore ? (
            <button type="button" className="btn" disabled={loadingMore} onClick={more}>
              {loadingMore ? 'Loading…' : 'Load More'}
            </button>
          ) : (
            <p className="activity-list-empty">{filtered ? 'End of the matching items.' : 'End of the list.'}</p>
          )}
        </div>
      )}
    </div>
  );
}
