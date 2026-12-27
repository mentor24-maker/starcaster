import React, { useCallback, useEffect, useRef, useState } from 'react';
import { done, end, errorText, failed } from '../admin-messages';
import { confirmDialog } from '../admin-dialog';

/**
 * CRM › Find (SC-1144, CRM overhaul 6 of 7). Search every contact, narrow with
 * conditions on any field, tag, pipeline stage, join date or last booking, and
 * save the result as a LIST. A list stores the rule, not the people, so it is
 * always current. Selected people can be tagged, moved to a pipeline column,
 * emailed (each send lands on the person's History) or exported.
 *
 * A React island mounted into #crmFindReactRoot by react-entry.js; the vanilla
 * CRM screen (public/js/crm.js) announces the open CRM list with the
 * `crm:find-opened` window event. Data: /api/crm/find/* (routes/crmFind.js).
 *
 * An empty result always says which search or condition found nobody
 * (landmine 17), and every change is read back from the server.
 */

export const FIND_OPENED_EVENT = 'crm:find-opened';
export const MAX_BULK = 500;

export type Rule = { field: string; op: string; value: string };
export type Filter = { search: string; match: 'all' | 'any'; rules: Rule[] };
export type Row = {
  id: string; label: string; email: string; phone: string; source: string;
  tags: string[]; stageId: string; stageName: string; createdAt: string;
};
export type FieldDef = { key: string; label: string; ops: string[]; kind: string; options?: string[] };
export type Stage = { id: string; name: string };
export type SavedList = { id: string; name: string; filter: Filter | null; filterError?: string };
export type Result = {
  rows: Row[]; total: number; matched: number; explanation: string;
  stages: Stage[]; tags: { tag: string; count: number }[]; fields: FieldDef[];
  notes: string[]; pipelineError: string;
};
export type BulkResult = { results: { id: string; label: string; ok: boolean; detail: string }[]; succeeded: number; failed: number };

type ApiFn = (path: string, options?: Record<string, unknown>) => Promise<{ data?: unknown }>;

function getApi(): ApiFn | null {
  const app = (window as unknown as { App?: { api?: ApiFn } }).App;
  return typeof app?.api === 'function' ? app.api : null;
}

export const OP_WORDS: Record<string, string> = {
  contains: 'contains', not_contains: 'does not contain', equals: 'is', not_equals: 'is not',
  starts_with: 'starts with', is_empty: 'is empty', is_known: 'has a value',
  has_tag: 'has the tag', not_has_tag: 'does not have the tag', is: 'is', is_not: 'is not',
  within_days: 'is within the last … days', older_than_days: 'is older than … days',
};
const NO_VALUE_OPS = ['is_empty', 'is_known'];
const EMPTY_FILTER: Filter = { search: '', match: 'all', rules: [] };

export function needsValue(op: string): boolean { return !NO_VALUE_OPS.includes(op); }

/** The first condition that is not finished yet, as a sentence; '' when all are complete. */
export function unfinishedRule(rules: Rule[]): string {
  for (let i = 0; i < rules.length; i += 1) {
    const r = rules[i];
    if (!r.field || !r.op) return `Condition ${i + 1} is not finished: choose what to look at.`;
    if (needsValue(r.op) && !r.value.trim()) return `Condition ${i + 1} is not finished: it needs a value.`;
  }
  return '';
}

export function sameFilter(a: Filter, b: Filter): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function csvCell(v: string): string {
  // A cell that starts with = + - @ is read as a formula by spreadsheets: defuse it.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** What the server adds for the file: each person's own field values and newest History date. */
export type ExportExtras = {
  columns: { key: string; label: string }[];
  people: Record<string, { values: Record<string, string>; lastActivity: string; unread: string[] }>;
};

/** The "Last activity" cell. Empty History and unreadable History must never read the same. */
export function lastActivityCell(p: ExportExtras['people'][string] | undefined): string {
  if (!p) return 'could not be read';
  const date = p.lastActivity.slice(0, 10);
  if (!date) return p.unread.length ? `could not be read (${p.unread.join(', ')})` : 'No activity';
  return p.unread.length ? `${date} (may be later: ${p.unread.join(', ')} could not be read)` : date;
}

/** The people shown, as a spreadsheet file's text. */
export function toCsv(rows: Row[], extras?: ExportExtras): string {
  const cols = extras?.columns || [];
  const head = ['Name', 'Email', 'Phone', 'Tags', 'Pipeline stage', 'Source', 'Added', ...(extras ? [...cols.map((c) => c.label), 'Last activity'] : [])];
  const lines = rows.map((r) => {
    const base = [r.label, r.email, r.phone, r.tags.join('; '), r.stageName, r.source, r.createdAt.slice(0, 10)];
    if (extras) {
      const p = extras.people[r.id];
      base.push(...cols.map((c) => p?.values[c.key] || ''), lastActivityCell(p));
    }
    return base.map(csvCell).join(',');
  });
  return [head.map(csvCell).join(','), ...lines].join('\r\n');
}

export function describeFilter(f: Filter, fields: FieldDef[], stages: Stage[]): string {
  const parts: string[] = [];
  if (f.search) parts.push(`matches "${f.search}"`);
  const rules = f.rules.map((r) => {
    const label = fields.find((x) => x.key === r.field)?.label || r.field;
    const value = r.field === 'stage' ? (stages.find((s) => s.id === r.value)?.name || r.value) : r.value;
    return `${label} ${OP_WORDS[r.op] || r.op}${needsValue(r.op) ? ` "${value}"` : ''}`;
  });
  if (rules.length) parts.push(rules.join(f.match === 'any' ? ' or ' : ' and '));
  return parts.length ? parts.join(' and ') : 'everyone';
}

export default function CrmFindPanel() {
  const [configId, setConfigId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>(EMPTY_FILTER);
  const [result, setResult] = useState<Result | null>(null);
  const [lists, setLists] = useState<SavedList[]>([]);
  const [listsError, setListsError] = useState('');
  const [activeList, setActiveList] = useState<string>('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [openCount, setOpenCount] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [listName, setListName] = useState('');
  const [tagText, setTagText] = useState('');
  const [stageId, setStageId] = useState('');
  const [mailSubject, setMailSubject] = useState('');
  const [mailBody, setMailBody] = useState('');
  const [showMail, setShowMail] = useState(false);
  const [bulkOut, setBulkOut] = useState<BulkResult | null>(null);
  const [bulkNote, setBulkNote] = useState('');
  const [exportNote, setExportNote] = useState('');
  const exportingRef = useRef(false);
  const current = useRef<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ configId?: string | null }>).detail?.configId || null;
      current.current = id;
      setResult(null); setLists([]); setListsError(''); setError(''); setFilter(EMPTY_FILTER);
      setActiveList(''); setPicked(new Set()); setBulkOut(null); setBulkNote('');
      setConfigId(id);
      setOpenCount((n) => n + 1);
    };
    window.addEventListener(FIND_OPENED_EVENT, onOpen);
    return () => window.removeEventListener(FIND_OPENED_EVENT, onOpen);
  }, []);

  const loadLists = useCallback(async (id: string) => {
    const api = getApi();
    if (!api) return;
    try {
      const res = await api(`/api/crm/find/lists?configId=${encodeURIComponent(id)}`);
      if (current.current === id) { setLists(((res.data as { lists?: SavedList[] })?.lists) || []); setListsError(''); }
    } catch (err) {
      if (current.current === id) { setLists([]); setListsError((err as Error)?.message || 'The saved lists could not be loaded.'); }
    }
  }, []);

  const run = useCallback(async (id: string, f: Filter) => {
    const api = getApi();
    if (!api) { setError('The app is not ready, so contacts cannot load. Reload the page.'); return; }
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await api('/api/crm/find/query', { method: 'POST', body: JSON.stringify({ configId: id, filter: f }) });
      if (current.current !== id || mine !== seq.current) return; // a newer search is already running
      setResult(res.data as Result);
      setError('');
      setPicked((prev) => {
        const keep = new Set((res.data as Result).rows.map((r) => r.id));
        return new Set([...prev].filter((x) => keep.has(x)));
      });
    } catch (err) {
      if (current.current === id && mine === seq.current) setError((err as Error)?.message || 'The search could not run.');
    } finally {
      if (current.current === id && mine === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => { if (configId) void loadLists(configId); }, [configId, openCount, loadLists]);

  // Re-run a moment after the last change. An unfinished condition pauses the search and says so,
  // because skipping it would show a wider list than the one described.
  const unfinished = unfinishedRule(filter.rules);
  useEffect(() => {
    if (!configId || unfinished) return undefined;
    const t = window.setTimeout(() => void run(configId, filter), 250);
    return () => window.clearTimeout(t);
  }, [configId, filter, unfinished, openCount, run]);

  const fields = result?.fields || [];
  const stages = result?.stages || [];
  const dirty = (() => {
    const l = lists.find((x) => x.id === activeList);
    return !!l && !!l.filter && !sameFilter(l.filter, filter);
  })();

  const setRule = (i: number, patch: Partial<Rule>) => setFilter((f) => ({ ...f, rules: f.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const addRule = () => {
    const first = fields[0];
    if (!first) return;
    setFilter((f) => ({ ...f, rules: [...f.rules, { field: first.key, op: first.ops[0], value: '' }] }));
  };
  const changeField = (i: number, key: string) => {
    const def = fields.find((x) => x.key === key);
    if (def) setRule(i, { field: key, op: def.ops[0], value: '' });
  };
  const changeOp = (i: number, op: string) => setRule(i, { op, value: needsValue(op) ? filter.rules[i].value : '' });

  const openList = (id: string) => {
    setActiveList(id);
    const l = lists.find((x) => x.id === id);
    setBulkOut(null);
    if (!l) { setFilter(EMPTY_FILTER); return; }
    if (!l.filter) { setError(`The list "${l.name}" has a filter that cannot be read (${l.filterError || 'unknown reason'}). Choose conditions and use Update List to repair it.`); setFilter(EMPTY_FILTER); return; }
    setError('');
    setFilter(l.filter);
  };

  const act = async (path: string, options: Record<string, unknown>, failure: string): Promise<{ data?: unknown } | null> => {
    const api = getApi();
    if (!api || !configId) return null;
    setError('');
    const actionId = `crm-find:${String(options.method || 'GET')} ${path}`;
    end(actionId); // trying the same thing again clears its old error
    try {
      return await api(path, options);
    } catch (err) {
      // The strip says it and keeps it; the in-panel line is only the
      // fallback if the strip is not there (SC-1178).
      const text = errorText(err, failure);
      if (!failed(actionId, text)) setError(text);
      return null;
    }
  };

  const saveNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configId || !listName.trim() || unfinished) return;
    const res = await act('/api/crm/find/lists', { method: 'POST', body: JSON.stringify({ crmConfigId: configId, name: listName.trim(), filter }) }, 'The list could not be saved.');
    if (!res) return;
    const saved = (res.data as { list?: SavedList })?.list;
    setListName('');
    await loadLists(configId);
    if (saved) setActiveList(saved.id);
  };
  const updateActive = async () => {
    if (!configId || !activeList || unfinished) return;
    const res = await act(`/api/crm/find/lists/${encodeURIComponent(activeList)}`, { method: 'PUT', body: JSON.stringify({ filter }) }, 'The list could not be updated.');
    if (res) await loadLists(configId);
  };
  const deleteActive = async () => {
    const l = lists.find((x) => x.id === activeList);
    if (!configId || !l) return;
    if (!(await confirmDialog({ title: 'Delete list', message: `Delete the list "${l.name}"? The people stay in the CRM; only the saved search is removed.`, confirmLabel: 'Delete list' }))) return;
    const res = await act(`/api/crm/find/lists/${encodeURIComponent(l.id)}`, { method: 'DELETE' }, 'The list could not be deleted.');
    if (res) { setActiveList(''); await loadLists(configId); }
  };

  const togglePick = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const rows = result?.rows || [];
  const allPicked = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const pickAll = () => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.id)));

  const bulk = async (body: Record<string, unknown>, label: string): Promise<boolean> => {
    if (!configId || !picked.size) return false;
    if (picked.size > MAX_BULK) { setError(`You chose ${picked.size} people; at most ${MAX_BULK} can be changed at once. Narrow the list first.`); return false; }
    setBulkOut(null); setBulkNote('');
    const res = await act('/api/crm/find/bulk', { method: 'POST', body: JSON.stringify({ configId, contactIds: [...picked], ...body }) }, `${label} did not run.`);
    if (!res) return false;
    const out = res.data as BulkResult;
    setBulkOut(out);
    const bulkText = `${label}: ${out.succeeded} done${out.failed ? `, ${out.failed} could not be` : ''}.`;
    const bulkId = `crm-find:bulk:${label}`;
    if (!(out.failed ? failed(bulkId, bulkText) : done(bulkId, bulkText))) setBulkNote(bulkText);
    await run(configId, filter); // show what the server kept
    return true;
  };

  const exportCsv = async () => {
    if (exportingRef.current) return; // a second click while one runs would make a second file
    const chosen = picked.size ? rows.filter((r) => picked.has(r.id)) : rows;
    if (!chosen.length) return;
    exportingRef.current = true;
    // The extra columns come from the server. If they cannot be had, say so and
    // write no file: a quiet file without them would look like a complete one.
    // The server answers at most MAX_BULK people at a time, so a longer list goes in batches.
    // Any batch failing means no file: a partial file would look like a complete one.
    try {
      const extras: ExportExtras = { columns: [], people: {} };
      for (let i = 0; i < chosen.length; i += MAX_BULK) {
        setExportNote(`Preparing the file: ${i} of ${chosen.length} people`);
        const ids = chosen.slice(i, i + MAX_BULK).map((r) => r.id);
        const res = await act('/api/crm/find/export-details', { method: 'POST', body: JSON.stringify({ configId, contactIds: ids }) }, 'The export could not be prepared, so no file was made.');
        if (!res) {
          // act() shows the server's own message; with no api at all it shows nothing, so say it here.
          if (!getApi() || !configId) setError('The export could not be prepared, so no file was made.');
          return;
        }
        const part = res.data as ExportExtras;
        if (i === 0) extras.columns = part.columns;
        Object.assign(extras.people, part.people);
      }
      const blob = new Blob([toCsv(chosen, extras)], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'crm-contacts.csv';
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } finally {
      exportingRef.current = false;
      setExportNote('');
    }
  };

  const sendMail = async () => {
    if (!mailSubject.trim() || !mailBody.trim()) { setError('Write a subject and a message first.'); return; }
    if (!(await confirmDialog({ title: 'Send email', message: `Send this email to ${picked.size} ${picked.size === 1 ? 'person' : 'people'}? It cannot be recalled. Anyone who unsubscribed is skipped.`, confirmLabel: `Send to ${picked.size} ${picked.size === 1 ? 'person' : 'people'}`, tone: 'primary' }))) return;
    const ok = await bulk({ action: 'email', subject: mailSubject, body: mailBody }, 'Email');
    if (ok) { setMailSubject(''); setMailBody(''); setShowMail(false); }
  };

  if (!configId) return null;

  const valueInput = (r: Rule, i: number) => {
    if (!needsValue(r.op)) return null;
    if (r.field === 'stage') {
      return (
        <select aria-label={`Condition ${i + 1} value`} value={r.value} onChange={(e) => setRule(i, { value: e.target.value })}>
          <option value="">Choose a column…</option>
          {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      );
    }
    if (r.op === 'within_days' || r.op === 'older_than_days') {
      return <input type="number" min={0} max={3650} aria-label={`Condition ${i + 1} days`} value={r.value} onChange={(e) => setRule(i, { value: e.target.value })} />;
    }
    const def = fields.find((x) => x.key === r.field);
    if (def?.options && def.options.length) {
      return (
        <select aria-label={`Condition ${i + 1} value`} value={r.value} onChange={(e) => setRule(i, { value: e.target.value })}>
          <option value="">Choose…</option>
          {def.options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    }
    return <input type="text" aria-label={`Condition ${i + 1} value`} list={r.field === 'tags' ? 'crm-find-tags' : undefined} maxLength={200} value={r.value} onChange={(e) => setRule(i, { value: e.target.value })} />;
  };

  return (
    <div className="crm-find">
      {error ? <p role="alert" className="crm-find-error">{error}</p> : null}
      {listsError ? <p role="alert" className="crm-find-error">The saved lists could not be loaded: {listsError}</p> : null}

      <div className="crm-find-lists">
        <label className="crm-find-field">Saved List
          <select value={activeList} onChange={(e) => openList(e.target.value)}>
            <option value="">{lists.length ? 'Everyone (no list)' : 'No saved lists yet'}</option>
            {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        {activeList ? (
          <>
            <button type="button" className="btn btn-save btn-sm" onClick={() => void updateActive()} disabled={!dirty || !!unfinished}>Update List With These Conditions</button>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => void deleteActive()}>Delete List</button>
          </>
        ) : null}
      </div>

      <div className="crm-find-search">
        <label className="crm-find-field">Search
          <input type="search" placeholder="Name, email, tag or anything in a field" maxLength={200} value={filter.search} onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value }))} />
        </label>
      </div>

      <datalist id="crm-find-tags">{(result?.tags || []).map((t) => <option key={t.tag} value={t.tag} />)}</datalist>

      {filter.rules.length > 1 ? (
        <div className="sc-radio-group" role="radiogroup" aria-label="How conditions combine">
          <label className="sc-radio-option"><input type="radio" name="crm-find-match" checked={filter.match === 'all'} onChange={() => setFilter((f) => ({ ...f, match: 'all' }))} /> <span className="sc-radio-label">Match All Conditions</span></label>
          <label className="sc-radio-option"><input type="radio" name="crm-find-match" checked={filter.match === 'any'} onChange={() => setFilter((f) => ({ ...f, match: 'any' }))} /> <span className="sc-radio-label">Match Any Condition</span></label>
        </div>
      ) : null}

      <ul className="crm-find-rules">
        {filter.rules.map((r, i) => {
          const def = fields.find((x) => x.key === r.field);
          return (
            <li key={i} className="crm-find-rule">
              <select aria-label={`Condition ${i + 1} field`} value={r.field} onChange={(e) => changeField(i, e.target.value)}>
                {fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
              </select>
              <select aria-label={`Condition ${i + 1} test`} value={r.op} onChange={(e) => changeOp(i, e.target.value)}>
                {(def?.ops || [r.op]).map((o) => <option key={o} value={o}>{OP_WORDS[o] || o}</option>)}
              </select>
              {valueInput(r, i)}
              <button type="button" className="btn btn-danger btn-sm" onClick={() => setFilter((f) => ({ ...f, rules: f.rules.filter((_, j) => j !== i) }))} aria-label={`Remove condition ${i + 1}`}>Remove</button>
            </li>
          );
        })}
      </ul>
      <p>
        <button type="button" className="btn btn-sm" onClick={addRule} disabled={!fields.length}>Add Condition</button>{' '}
        {filter.search || filter.rules.length ? <button type="button" className="btn btn-sm" onClick={() => { setFilter(EMPTY_FILTER); setActiveList(''); }}>Clear</button> : null}
      </p>
      {unfinished ? <p className="meta" role="status">{unfinished} The results below are from before it.</p> : null}

      {loading && !result ? <p className="meta">Loading contacts…</p> : null}
      {result ? (
        <>
          {result.pipelineError ? <p className="meta" role="alert">The pipeline could not be read ({result.pipelineError}), so pipeline stages are not shown.</p> : null}
          {result.notes.map((n) => <p key={n} className="meta">{n}</p>)}
          <p className="crm-find-count" role="status">
            <strong>{result.matched}</strong> of {result.total} {result.total === 1 ? 'person' : 'people'} match: {describeFilter(filter, fields, stages)}.
          </p>
          {result.explanation ? <p className="crm-find-empty" role="status">{result.explanation}</p> : null}

          {rows.length ? (
            <>
              <div className="crm-find-bulk">
                <label className="crm-find-check"><input type="checkbox" checked={allPicked} onChange={pickAll} aria-label="Choose everyone shown" /> Choose Everyone Shown ({rows.length})</label>
                <span className="meta">{picked.size} chosen{picked.size > MAX_BULK ? ` — more than ${MAX_BULK}, narrow the list` : ''}</span>
                <input type="text" list="crm-find-tags" placeholder="Tag name" aria-label="Tag to add or remove" maxLength={80} value={tagText} onChange={(e) => setTagText(e.target.value)} />
                <button type="button" className="btn btn-sm" disabled={!picked.size || !tagText.trim()} onClick={() => void bulk({ action: 'add_tag', tag: tagText.trim() }, 'Add tag')}>Add Tag</button>
                <button type="button" className="btn btn-danger btn-sm" disabled={!picked.size || !tagText.trim()} onClick={() => void bulk({ action: 'remove_tag', tag: tagText.trim() }, 'Remove tag')}>Remove Tag</button>
                <select aria-label="Pipeline column to move to" value={stageId} onChange={(e) => setStageId(e.target.value)}>
                  <option value="">Pipeline column…</option>
                  {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button type="button" className="btn btn-sm" disabled={!picked.size || !stageId} onClick={() => void bulk({ action: 'move_stage', stageId }, 'Move to column')}>Move to Column</button>
                <button type="button" className="btn btn-sm" disabled={!picked.size} onClick={() => setShowMail((v) => !v)}>Email…</button>
                <button type="button" className="btn btn-sm" disabled={!!exportNote} onClick={() => void exportCsv()}>{exportNote ? 'Exporting…' : `Export ${picked.size ? `${picked.size} Chosen` : `All ${rows.length} Shown`}`}</button>
                {exportNote ? <span role="status" className="crm-find-note">{exportNote}</span> : null}
              </div>
              {showMail ? (
                <div className="crm-find-mail">
                  <label className="crm-find-field">Subject <input type="text" maxLength={200} value={mailSubject} onChange={(e) => setMailSubject(e.target.value)} /></label>
                  <label className="crm-find-field">Message <textarea rows={6} value={mailBody} onChange={(e) => setMailBody(e.target.value)} placeholder="Hi {{firstName}}, …" /></label>
                  <p className="meta">{'{{firstName}}'}, {'{{lastName}}'} and {'{{email}}'} are filled in for each person. Each email is written onto that person's History. At most 100 people at a time.</p>
                  <button type="button" className="btn btn-sm" disabled={!picked.size} onClick={() => void sendMail()}>Send to {picked.size} {picked.size === 1 ? 'Person' : 'People'}</button>
                </div>
              ) : null}
              {bulkNote ? <p role="status" className={bulkOut && bulkOut.failed ? 'crm-find-error' : 'meta'}>{bulkNote}</p> : null}
              {bulkOut && bulkOut.results.some((x) => !x.ok || x.detail) ? (
                <ul className="crm-find-bulk-results">
                  {bulkOut.results.filter((x) => !x.ok || x.detail).map((x) => <li key={x.id} className={x.ok ? 'meta' : 'crm-find-error'}>{x.label}: {x.ok ? x.detail : `not done — ${x.detail}`}</li>)}
                </ul>
              ) : null}

              <div className="crm-find-table-wrap">
                <table className="crm-find-table">
                  <thead><tr><th scope="col"><span className="sr-only">Choose</span></th><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Tags</th><th scope="col">Pipeline</th><th scope="col">Source</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td><input type="checkbox" checked={picked.has(r.id)} onChange={() => togglePick(r.id)} aria-label={`Choose ${r.label}`} /></td>
                        <td>{r.label}</td>
                        <td>{r.email}</td>
                        <td>{r.tags.join(', ')}</td>
                        <td>{r.stageName}</td>
                        <td>{r.source}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {!activeList && !unfinished ? (
            <form className="crm-find-save" onSubmit={saveNew}>
              <label className="crm-find-field">Save These Conditions As a List <input type="text" maxLength={120} placeholder="e.g. Junior tennis, booked lately" value={listName} onChange={(e) => setListName(e.target.value)} /></label>
              <button type="submit" className="btn btn-save" disabled={!listName.trim()}>Save List</button>
              <span className="meta">A list keeps the conditions, not the people, so it stays up to date by itself.</span>
            </form>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
