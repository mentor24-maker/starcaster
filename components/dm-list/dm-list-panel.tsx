import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Engage › DM list — the people Dane is connected to on each platform, with a
 * tick box for who he wants to message (SC-991). A React island mounted into
 * #dmListReactRoot by react-entry.js. Data: /api/engage/social-contacts
 * (routes/socialContacts.js over lib/socialContactsStore.js).
 *
 * People come in from a platform's own export file (LinkedIn's Connections.csv
 * works as-is): no platform lets an app read a connections list directly.
 * A Flag button puts a person into CRM › Activity list as a "profile" item
 * linked by id (SC-1137); the list reads back who is flagged so it can say
 * "Flagged". Nothing here sends a message. Ticking saves at once; a failed save puts the
 * box back and says so. Empty is always explained (CLAUDE.md landmine 17).
 */

const LIST_PATH = '/api/engage/social-contacts';
const IMPORT_PATH = '/api/engage/social-contacts/import';
const ACTIVITY_PATH = '/api/activity-items';
const FLAGGED_PATH = '/api/activity-items/flagged-profiles';

/** The window event public/js/projectContext.js emits on every project switch. */
export const PROJECT_SWITCH_EVENT = 'projectContext:session-changed';

export const PLATFORMS = ['LinkedIn', 'X', 'Bluesky', 'Facebook', 'Instagram', 'Substack', 'Other'];

export type DmContact = {
  id: string;
  platform: string;
  name: string;
  headline: string;
  profileUrl: string;
  handle: string;
  selected: boolean;
};

export type ImportResult = {
  platform: string;
  total: number;
  added: number;
  alreadyHad: number;
  repeatsInFile: number;
  skipped: Array<{ line: number; reason: string }>;
};

type Filters = { platform: string; search: string; tickedOnly: boolean };

type ApiFn = (path: string, options?: Record<string, unknown>) => Promise<{ data?: unknown }>;

function getApi(): ApiFn | null {
  const app = (window as unknown as { App?: { api?: ApiFn } }).App;
  return typeof app?.api === 'function' ? app.api : null;
}

export type FlagResult = { added?: number; updated?: number; unchanged?: number; linked?: number; refused?: Array<{ reason: string }> };

/** The activity item a flag creates: the person's profile link, linked by id. */
export function flagItem(c: DmContact) {
  return { kind: 'profile', url: c.profileUrl, title: c.name, source: c.platform, linkedSocialContactId: c.id };
}

/** Why a person cannot be flagged, or '' when they can. */
export function cannotFlagReason(c: DmContact): string {
  return /^https?:\/\//i.test(c.profileUrl || '') ? '' : `${c.name} has no profile link, so there is nothing to flag.`;
}

export function errorText(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return message.trim() || fallback;
}

export function filterContacts(all: DmContact[], filters: Filters): DmContact[] {
  const needle = filters.search.trim().toLowerCase();
  return all.filter((c) => {
    if (filters.platform && c.platform !== filters.platform) return false;
    if (filters.tickedOnly && !c.selected) return false;
    if (needle && !c.name.toLowerCase().includes(needle)) return false;
    return true;
  });
}

/** "N people · M ticked" — what the header says about what is SHOWN. */
export function countLine(shown: DmContact[]): string {
  const ticked = shown.filter((c) => c.selected).length;
  return `${shown.length} ${shown.length === 1 ? 'person' : 'people'} · ${ticked} ticked`;
}

/** Why the list is empty, naming the filter that emptied it. */
export function emptyMessage(total: number, filters: Filters): string {
  if (total === 0) {
    return 'No contacts yet. Import a file from LinkedIn, X, Bluesky or another platform to start.';
  }
  const parts: string[] = [];
  if (filters.platform) parts.push(`on ${filters.platform}`);
  if (filters.search.trim()) parts.push(`named "${filters.search.trim()}"`);
  if (filters.tickedOnly) parts.push('that are ticked');
  return `No people ${parts.join(' ')} — ${total} ${total === 1 ? 'person is' : 'people are'} in the list, but none match.`;
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function profileOf(c: DmContact): string {
  return c.profileUrl || (c.handle ? `@${c.handle}` : '');
}

/** The ticked people as CSV: name, platform, profile link. */
export function tickedCsv(all: DmContact[]): string {
  const rows = all.filter((c) => c.selected).map((c) => [c.name, c.platform, profileOf(c)].map(csvCell).join(','));
  return ['Name,Platform,Profile link', ...rows].join('\r\n') + '\r\n';
}

/** The ticked people, one per line, for pasting. */
export function tickedText(all: DmContact[]): string {
  return all.filter((c) => c.selected).map((c) => [c.name, c.platform, profileOf(c)].join(', ')).join('\n');
}

export function importSummary(r: ImportResult): string {
  const skipped = r.skipped.length;
  let line = `Added ${r.added} ${r.added === 1 ? 'person' : 'people'} · already had ${r.alreadyHad}`;
  if (r.repeatsInFile) line += ` · ${r.repeatsInFile} repeated in the file`;
  line += ` · skipped ${skipped}`;
  if (skipped) {
    const why = new Map<string, number>();
    for (const s of r.skipped) {
      const key = s.reason.replace(/ for .*/, '');
      why.set(key, (why.get(key) || 0) + 1);
    }
    line += ` (${[...why].map(([k, n]) => `${n} with ${k}`).join(', ')})`;
  }
  return line + '.';
}

export default function DmListPanel() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const seq = useRef(0);
  const epoch = useRef(0);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const latest = useRef(new Map<string, number>());
  const inFlight = useRef(new Set<string>());
  const [contacts, setContacts] = useState<DmContact[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const [flagging, setFlagging] = useState<Set<string>>(new Set());
  const [importPlatform, setImportPlatform] = useState('LinkedIn');
  const [filters, setFilters] = useState<Filters>({ platform: '', search: '', tickedOnly: false });

  const load = useCallback(async () => {
    const api = getApi();
    if (!api) {
      setError('The admin app is still loading — try again in a moment.');
      return;
    }
    const mine = ++seq.current;
    try {
      const reply = await api(LIST_PATH);
      if (mine !== seq.current) return;
      setContacts(Array.isArray(reply?.data) ? (reply.data as DmContact[]) : []);
      setError('');
      try {
        const marks = await api(FLAGGED_PATH);
        if (mine !== seq.current) return;
        const ids = (marks?.data as { socialContactIds?: string[] } | undefined)?.socialContactIds;
        setFlagged(new Set([...(Array.isArray(ids) ? ids : []), ...inFlight.current]));
      } catch (err) {
        if (mine !== seq.current) return;
        setFlagged(new Set());
        setNotice(`Who is flagged could not be read, so Flag buttons may be out of date: ${errorText(err, 'unknown error')}`);
      }
    } catch (err) {
      if (mine !== seq.current) return;
      setContacts(null);
      setError(`The DM list could not be read: ${errorText(err, 'unknown error')}`);
    }
  }, []);

  // Load each time the page is shown.
  useEffect(() => {
    const page = hostRef.current?.closest('.app-page');
    const visible = () => !page || !page.classList.contains('hidden');
    if (visible()) void load();
    if (!page || typeof MutationObserver === 'undefined') return undefined;
    let was = visible();
    const observer = new MutationObserver(() => {
      const now = visible();
      if (now && !was) void load();
      was = now;
    });
    observer.observe(page, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, [load]);

  // A project switch: drop the old client's people at once, read the new one's.
  useEffect(() => {
    const onSwitch = () => {
      seq.current += 1;
      epoch.current += 1;
      setContacts(null);
      setError('');
      setNotice('');
      setImportError('');
      setImporting(false);
      setFlagged(new Set());
      setFlagging(new Set());
      inFlight.current.clear();
      latest.current.clear();
      setFilters({ platform: '', search: '', tickedOnly: false });
      const page = hostRef.current?.closest('.app-page');
      if (!page || !page.classList.contains('hidden')) void load();
    };
    window.addEventListener(PROJECT_SWITCH_EVENT, onSwitch);
    return () => window.removeEventListener(PROJECT_SWITCH_EVENT, onSwitch);
  }, [load]);

  const toggle = async (contact: DmContact) => {
    const api = getApi();
    if (!api) return;
    const mine = epoch.current;
    const ticket = (latest.current.get(contact.id) || 0) + 1;
    latest.current.set(contact.id, ticket);
    const isLatest = () => latest.current.get(contact.id) === ticket;
    const next = !contact.selected;
    const set = (value: boolean) => setContacts((list) => (list || []).map((c) => (c.id === contact.id ? { ...c, selected: value } : c)));
    set(next);
    setError('');
    try {
      const reply = await api(`${LIST_PATH}/${encodeURIComponent(contact.id)}`, { method: 'PATCH', body: JSON.stringify({ selected: next }) });
      if (mine !== epoch.current || !isLatest()) return;
      const saved = reply?.data as DmContact | undefined;
      if (saved && typeof saved.selected === 'boolean') set(saved.selected);
    } catch (err) {
      if (mine !== epoch.current || !isLatest()) return;
      set(contact.selected);
      setError(`The tick for ${contact.name} did not save, so it was put back: ${errorText(err, 'unknown error')}`);
    }
  };

  const flag = async (contact: DmContact) => {
    const api = getApi();
    if (!api || flagged.has(contact.id) || flagging.has(contact.id)) return;
    const blocked = cannotFlagReason(contact);
    if (blocked) {
      setError(blocked);
      return;
    }
    const mine = epoch.current;
    inFlight.current.add(contact.id);
    setFlagging((s) => new Set(s).add(contact.id));
    setError('');
    setNotice('');
    try {
      const reply = await api(ACTIVITY_PATH, { method: 'POST', body: JSON.stringify({ items: [flagItem(contact)] }) });
      if (mine !== epoch.current) return;
      const result = (reply?.data || {}) as FlagResult;
      const why = result.refused?.[0]?.reason;
      if (why) {
        setError(`${contact.name} was not flagged: ${why}.`);
        return;
      }
      // Only a reply that says the row was added or linked proves the flag was
      // saved; anything else must not read as "Flagged".
      if (!(result.added || result.linked)) {
        setError(`${contact.name} was not flagged: the list did not confirm it saved. Try again.`);
        return;
      }
      setFlagged((s) => new Set(s).add(contact.id));
      setNotice(`Flagged ${contact.name} — they are in CRM › Activity list.`);
    } catch (err) {
      if (mine !== epoch.current) return;
      setError(`${contact.name} was not flagged: ${errorText(err, 'unknown error')}`);
    } finally {
      inFlight.current.delete(contact.id);
      if (mine === epoch.current) {
        setFlagging((s) => {
          const next = new Set(s);
          next.delete(contact.id);
          return next;
        });
      }
    }
  };

  const onFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    const api = getApi();
    if (!file || !api) return;
    const mine = epoch.current;
    setImporting(true);
    setImportError('');
    setNotice('');
    try {
      const csv = await file.text();
      const reply = await api(IMPORT_PATH, { method: 'POST', body: JSON.stringify({ platform: importPlatform, csv }) });
      if (mine !== epoch.current) return;
      setNotice(importSummary(reply.data as ImportResult));
      await load();
    } catch (err) {
      if (mine !== epoch.current) return;
      setImportError(`Nothing was imported: ${errorText(err, 'unknown error')}`);
    } finally {
      if (mine === epoch.current) setImporting(false);
    }
  };

  const copyTicked = async () => {
    const text = tickedText(contacts || []);
    if (!text) {
      setNotice('Nothing is ticked yet, so there is nothing to copy.');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`Copied ${text.split('\n').length} ticked people.`);
    } catch (err) {
      setError(`Copying did not work in this browser: ${errorText(err, 'clipboard refused')}. Use Download Ticked instead.`);
    }
  };

  const downloadTicked = () => {
    const all = contacts || [];
    if (!all.some((c) => c.selected)) {
      setNotice('Nothing is ticked yet, so there is nothing to download.');
      return;
    }
    const url = URL.createObjectURL(new Blob([tickedCsv(all)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'dm-list.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const all = contacts || [];
  const shown = filterContacts(all, filters);
  const platformsPresent = PLATFORMS.filter((p) => all.some((c) => c.platform === p));

  return (
    <div className="dm-list-panel" ref={hostRef}>
      <div className="dm-list-toolbar">
        <label>
          Platform of the File{' '}
          <select value={importPlatform} onChange={(e) => setImportPlatform(e.target.value)} disabled={importing}>
            {PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={onFile} hidden data-testid="dm-import-file" />
        <button type="button" className="btn" disabled={importing} onClick={() => fileRef.current?.click()}>
          {importing ? 'Importing…' : 'Import CSV'}
        </button>
        <button type="button" className="btn" onClick={copyTicked} disabled={!contacts}>Copy Ticked</button>
        <button type="button" className="btn" onClick={downloadTicked} disabled={!contacts}>Download Ticked</button>
      </div>
      {importError ? <p className="dm-list-error" role="alert">{importError}</p> : null}
      {error ? <p className="dm-list-error" role="alert">{error}</p> : null}
      {notice ? <p className="dm-list-notice" role="status">{notice}</p> : null}

      {contacts === null ? (
        error ? null : <p className="dm-list-empty">Loading the DM list…</p>
      ) : (
        <>
          <div className="dm-list-filters">
            <select aria-label="Platform" value={filters.platform} onChange={(e) => setFilters({ ...filters, platform: e.target.value })}>
              <option value="">All platforms</option>
              {platformsPresent.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <input
              type="search"
              aria-label="Search by name"
              placeholder="Search by name"
              value={filters.search}
              onChange={(e) => setFilters({ ...filters, search: e.target.value })}
            />
            <label>
              <input type="checkbox" checked={filters.tickedOnly} onChange={(e) => setFilters({ ...filters, tickedOnly: e.target.checked })} /> Ticked Only
            </label>
            <strong className="dm-list-count" data-testid="dm-count">{countLine(shown)}</strong>
          </div>
          {shown.length === 0 ? (
            <p className="dm-list-empty">{emptyMessage(all.length, filters)}</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>DM</th><th>Name</th><th>Platform</th><th>Headline / company</th><th>Profile</th><th>Activity list</th></tr>
                </thead>
                <tbody>
                  {shown.map((c) => (
                    <tr key={c.id}>
                      <td><input type="checkbox" aria-label={`Message ${c.name}`} checked={c.selected} onChange={() => void toggle(c)} /></td>
                      <td>{c.name}</td>
                      <td>{c.platform}</td>
                      <td>{c.headline}</td>
                      <td>
                        {c.profileUrl
                          ? <a href={c.profileUrl} target="_blank" rel="noopener noreferrer">Open profile</a>
                          : c.handle ? `@${c.handle}` : ''}
                      </td>
                      <td>
                        {flagged.has(c.id) ? (
                          <span className="meta">Flagged</span>
                        ) : (
                          <button
                            type="button"
                            className="btn"
                            aria-label={`Flag ${c.name}`}
                            title={cannotFlagReason(c) || 'Add to CRM › Activity list'}
                            disabled={flagging.has(c.id) || Boolean(cannotFlagReason(c))}
                            onClick={() => void flag(c)}
                          >{flagging.has(c.id) ? 'Flagging…' : 'Flag'}</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
