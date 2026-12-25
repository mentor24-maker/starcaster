import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * CRM › Import & merge (SC-1145, CRM overhaul 7 of 7).
 *
 *  1. Import: choose a spreadsheet (CSV), match its columns to this CRM list's
 *     fields, PREVIEW what would happen, then import. The result says how many
 *     people were added, updated or skipped, and every skip names its line in
 *     the file and why.
 *  2. Duplicates: people who look like the same person (same email, same phone,
 *     or the same name), with a Merge button that keeps every History entry.
 *
 * A React island mounted into #crmImportReactRoot by react-entry.js; the
 * vanilla CRM screen (public/js/crm.js) announces the open CRM list with the
 * `crm:import-opened` window event. Data: /api/crm/import/* (routes/crmImport.js).
 */

export const IMPORT_OPENED_EVENT = 'crm:import-opened';
export const MAX_FILE_BYTES = 2_000_000;

export type Target = { key: string; label: string };
export type Mapping = Record<string, number | ''>;
export type Counts = { rows: number; added: number; updated: number; skipped: number };
export type Skip = { line: number; email: string; reason: string };
export type PreviewData = {
  counts: Counts;
  sampleAdds: { line: number; email: string; fields: string[]; tags: string[] }[];
  sampleUpdates: { line: number; email: string; changed: string[] }[];
  skips: Skip[];
  skipsHidden: number;
};
export type FileInfo = { headers: string[]; rowCount: number; sampleRows: string[][]; targets: Target[]; suggestedMapping: Record<string, number>; preview: PreviewData | null };
export type RunResult = { added: number; updated: number; skipped: number; failed: number; skips: Skip[]; skipsHidden: number; failures: Skip[] };
export type DupContact = { id: string; email: string; name: string; phone: string; createdAt: string; source: string; tags: string[] };
export type DupGroup = { contactIds: string[]; reasons: string[]; reasonText: string; strong: boolean; truncated?: boolean; contacts: DupContact[] };

type ApiFn = (path: string, options?: Record<string, unknown>) => Promise<{ data?: unknown }>;

function getApi(): ApiFn | null {
  const app = (window as unknown as { App?: { api?: ApiFn } }).App;
  return typeof app?.api === 'function' ? app.api : null;
}

/** "3 will be added, 2 updated and 1 skipped" — only the parts that are not zero, and never an empty sentence. */
export function describeCounts(c: Counts, past = false): string {
  const parts: string[] = [];
  if (c.added) parts.push(`${c.added} ${past ? 'added' : 'will be added'}`);
  if (c.updated) parts.push(`${c.updated} ${past ? 'updated' : 'will be updated'}`);
  if (c.skipped) parts.push(`${c.skipped} ${past ? 'skipped' : 'will be skipped'}`);
  if (!parts.length) return `Nothing ${past ? 'was' : 'would be'} added or changed.`;
  return `${c.rows} ${c.rows === 1 ? 'row' : 'rows'} in the file: ${parts.join(', ')}.`;
}

/** Skip reasons grouped, so 150 identical lines read as "150 lines: no email address". */
export function groupSkips(skips: Skip[]): { reason: string; lines: number[]; count: number }[] {
  const by = new Map<string, number[]>();
  for (const s of skips) {
    const key = s.reason.replace(/line \d+/, 'an earlier line').replace(/"[^"]*" is not an email address/, 'not an email address');
    if (!by.has(key)) by.set(key, []);
    by.get(key)!.push(s.line);
  }
  return [...by.entries()].map(([reason, lines]) => ({ reason, lines, count: lines.length }));
}

export function mappingToPayload(m: Mapping): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(m)) if (v !== '') out[k] = Number(v);
  return out;
}

export default function CrmImportPanel() {
  const [configId, setConfigId] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [csv, setCsv] = useState('');
  const [info, setInfo] = useState<FileInfo | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [tag, setTag] = useState('');
  const [updateExisting, setUpdateExisting] = useState(true);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [groups, setGroups] = useState<DupGroup[] | null>(null);
  const [dupTotal, setDupTotal] = useState(0);
  const [dupError, setDupError] = useState('');
  const [keep, setKeep] = useState<Record<number, string>>({});
  const [skipMerge, setSkipMerge] = useState<Record<number, Set<string>>>({});
  const [mergeMsg, setMergeMsg] = useState('');
  const [openCount, setOpenCount] = useState(0);
  const current = useRef<string | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ configId?: string | null }>).detail?.configId || null;
      current.current = id;
      setFileName(''); setCsv(''); setInfo(null); setMapping({}); setPreview(null); setResult(null); setError('');
      setGroups(null); setDupError(''); setMergeMsg(''); setKeep({}); setSkipMerge({});
      setConfigId(id);
      setOpenCount((n) => n + 1);
    };
    window.addEventListener(IMPORT_OPENED_EVENT, onOpen);
    return () => window.removeEventListener(IMPORT_OPENED_EVENT, onOpen);
  }, []);

  const loadDuplicates = useCallback(async (id: string) => {
    const api = getApi();
    if (!api) { setDupError('The app is not ready. Reload the page.'); return; }
    try {
      const res = await api(`/api/crm/import/duplicates?configId=${encodeURIComponent(id)}`);
      if (current.current !== id) return;
      const d = res.data as { groups: DupGroup[]; total: number };
      setGroups(d.groups); setDupTotal(d.total); setDupError('');
      setKeep(Object.fromEntries(d.groups.map((g, i) => [i, g.contactIds[0]])));
      setSkipMerge({});
    } catch (err) {
      if (current.current === id) { setGroups(null); setDupError((err as Error)?.message || 'Duplicates could not be looked for.'); }
    }
  }, []);

  useEffect(() => { if (configId) void loadDuplicates(configId); }, [configId, openCount, loadDuplicates]);

  const call = async (path: string, body: Record<string, unknown>): Promise<unknown | null> => {
    const api = getApi();
    if (!api) { setError('The app is not ready. Reload the page.'); return null; }
    try {
      const res = await api(path, { method: 'POST', body: JSON.stringify({ configId, ...body }) });
      return res.data;
    } catch (err) {
      setError((err as Error)?.message || 'That did not work.');
      return null;
    }
  };

  const chooseFile = async (file: File | undefined) => {
    setError(''); setResult(null); setPreview(null); setInfo(null);
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) { setError(`That file is ${(file.size / 1e6).toFixed(1)} MB; the most that can be imported at once is ${MAX_FILE_BYTES / 1e6} MB. Split it and import the pieces.`); return; }
    setBusy(true);
    try {
      const body = await file.text();
      setFileName(file.name); setCsv(body);
      const data = (await call('/api/crm/import/preview', { csv: body })) as FileInfo | null;
      if (data) {
        setInfo(data);
        const m: Mapping = {};
        for (const t of data.targets) m[t.key] = data.suggestedMapping[t.key] ?? '';
        setMapping(m);
      }
    } finally { setBusy(false); }
  };

  const previewIt = async () => {
    setBusy(true); setError(''); setResult(null);
    try {
      const data = (await call('/api/crm/import/preview', { csv, mapping: mappingToPayload(mapping), tag, updateExisting })) as FileInfo | null;
      if (data) setPreview(data.preview);
    } finally { setBusy(false); }
  };

  const runIt = async () => {
    setBusy(true); setError('');
    try {
      const data = (await call('/api/crm/import/run', { csv, mapping: mappingToPayload(mapping), tag, updateExisting, fileName })) as RunResult | null;
      if (data) {
        setResult(data); setPreview(null); setInfo(null); setCsv(''); setFileName('');
        if (configId) void loadDuplicates(configId);
      }
    } finally { setBusy(false); }
  };

  const mergeGroup = async (gi: number) => {
    const g = groups?.[gi];
    if (!g) return;
    const keepId = keep[gi] || g.contactIds[0];
    const left = skipMerge[gi] || new Set<string>();
    const mergeIds = g.contactIds.filter((id) => id !== keepId && !left.has(id));
    if (!mergeIds.length) { setMergeMsg('Tick at least one other person to merge into the one you are keeping.'); return; }
    setBusy(true); setError(''); setMergeMsg('');
    try {
      const data = (await call('/api/crm/import/merge', { keepId, mergeIds })) as { merged: number; steps: { label: string; ok: boolean; moved: number }[] } | null;
      if (data) {
        const moved = data.steps.reduce((n, s) => n + (s.moved || 0), 0);
        setMergeMsg(`Merged ${data.merged} duplicate${data.merged === 1 ? '' : 's'} into one contact. ${moved} History record${moved === 1 ? ' was' : 's were'} moved across; none were lost.`);
        if (configId) await loadDuplicates(configId);
      }
    } finally { setBusy(false); }
  };

  if (!configId) return <p className="page-copy">Open a CRM list to import people into it or to look for duplicates.</p>;

  const label = (c: DupContact) => c.name || c.email || c.id;
  const noEmail = info && mapping.email === '';

  return (
    <div className="crm-import">
      {error ? <p className="crm-import-error" role="alert">{error}</p> : null}

      <section className="crm-import-section" aria-labelledby="crmImportH">
        <h4 id="crmImportH">Import from a spreadsheet</h4>
        <p className="page-copy">Save your spreadsheet as CSV, choose it here, and say which column is which. Nothing is saved until you press Import. People already in this list are matched by email and only have blanks filled in; nobody is overwritten.</p>
        <label className="crm-import-field">
          <span>Spreadsheet File (CSV)</span>
          <input type="file" accept=".csv,text/csv,text/plain" disabled={busy} onChange={(e) => void chooseFile(e.target.files?.[0])} />
        </label>

        {info ? (
          <div className="crm-import-map">
            <p><strong>{fileName}</strong>: {info.rowCount} {info.rowCount === 1 ? 'person' : 'people'} found.</p>
            <table className="crm-import-table">
              <thead><tr><th>Field in this CRM</th><th>Column in your file</th></tr></thead>
              <tbody>
                {info.targets.map((t) => (
                  <tr key={t.key}>
                    <td><label htmlFor={`crmImportMap_${t.key}`}>{t.label}{t.key === 'email' ? ' (required)' : ''}</label></td>
                    <td>
                      <select id={`crmImportMap_${t.key}`} value={mapping[t.key] ?? ''} onChange={(e) => { setPreview(null); setMapping((m) => ({ ...m, [t.key]: e.target.value === '' ? '' : Number(e.target.value) })); }}>
                        <option value="">Do not import</option>
                        {info.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}{info.sampleRows[0]?.[i] ? ` (e.g. ${info.sampleRows[0][i].slice(0, 30)})` : ''}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="crm-import-options">
              <label className="crm-import-field"><span>Tag Everyone in This File With (Optional)</span>
                <input type="text" value={tag} maxLength={60} onChange={(e) => { setTag(e.target.value); setPreview(null); }} />
              </label>
              <label className="crm-import-check"><input type="checkbox" checked={updateExisting} onChange={(e) => { setUpdateExisting(e.target.checked); setPreview(null); }} /> Fill in Blanks for People Already in This List</label>
            </div>
            {noEmail ? <p className="crm-import-error">Choose the column that holds the email address. People are matched by email, so it cannot be skipped.</p> : null}
            <button type="button" className="btn" disabled={busy || !!noEmail} onClick={() => void previewIt()}>Preview</button>
          </div>
        ) : null}

        {preview ? (
          <div className="crm-import-preview" aria-live="polite">
            <p><strong>{describeCounts(preview.counts)}</strong></p>
            {preview.sampleAdds.length ? <p>New, for example: {preview.sampleAdds.map((a) => a.email).join(', ')}.</p> : null}
            {preview.sampleUpdates.length ? <p>Updated, for example: {preview.sampleUpdates.map((u) => `${u.email} (fills ${u.changed.join(', ')})`).join('; ')}.</p> : null}
            <SkipList skips={preview.skips} hidden={preview.skipsHidden} />
            <button type="button" className="btn btn-primary" disabled={busy || (preview.counts.added + preview.counts.updated === 0)} onClick={() => void runIt()}>
              {`Import ${preview.counts.added + preview.counts.updated} ${preview.counts.added + preview.counts.updated === 1 ? 'person' : 'people'}`}
            </button>
            {preview.counts.added + preview.counts.updated === 0 ? <p className="crm-import-error">Nobody would be added or changed, so there is nothing to import. The reasons are listed above.</p> : null}
          </div>
        ) : null}

        {result ? (
          <div className="crm-import-result" aria-live="polite">
            <p><strong>{describeCounts({ rows: result.added + result.updated + result.skipped + result.failed, added: result.added, updated: result.updated, skipped: result.skipped }, true)}</strong></p>
            {result.failed ? (
              <div className="crm-import-error" role="alert">
                <p>{result.failed} could not be saved. They are NOT in the CRM:</p>
                <ul>{result.failures.map((f) => <li key={`${f.line}`}>Line {f.line}: {f.email} ({f.reason})</li>)}</ul>
              </div>
            ) : null}
            <SkipList skips={result.skips} hidden={result.skipsHidden} />
          </div>
        ) : null}
      </section>

      <section className="crm-import-section" aria-labelledby="crmDupH">
        <h4 id="crmDupH">Duplicates</h4>
        <p className="page-copy">People who look like the same person. Pick the one to keep; the others are folded into them, and every form, booking, note, follow-up and pipeline move comes along.</p>
        {mergeMsg ? <p className="crm-import-result" role="status">{mergeMsg}</p> : null}
        {dupError ? <p className="crm-import-error" role="alert">{dupError}</p> : null}
        {groups && groups.length === 0 ? <p>No duplicates found among {dupTotal} {dupTotal === 1 ? 'contact' : 'contacts'}: nobody shares an email address, a phone number or a full name.</p> : null}
        {(groups || []).map((g, gi) => (
          <fieldset key={g.contactIds.join('|')} className="crm-import-group">
            <legend>{g.strong ? 'Same person' : 'Maybe the same person'}: {g.reasonText}</legend>
            <table className="crm-import-table">
              <thead><tr><th>Keep</th><th>Merge in</th><th>Name</th><th>Email</th><th>Phone</th><th>Added</th></tr></thead>
              <tbody>
                {g.contacts.map((c) => {
                  const isKeep = (keep[gi] || g.contactIds[0]) === c.id;
                  return (
                    <tr key={c.id}>
                      <td><input type="radio" name={`keep_${gi}`} aria-label={`Keep ${label(c)}`} checked={isKeep} onChange={() => setKeep((k) => ({ ...k, [gi]: c.id }))} /></td>
                      <td><input type="checkbox" aria-label={`Merge ${label(c)}`} disabled={isKeep} checked={!isKeep && !(skipMerge[gi] || new Set()).has(c.id)}
                        onChange={(e) => setSkipMerge((s) => { const next = new Set(s[gi] || []); if (e.target.checked) next.delete(c.id); else next.add(c.id); return { ...s, [gi]: next }; })} /></td>
                      <td>{c.name || '—'}</td><td>{c.email || '—'}</td><td>{c.phone || '—'}</td><td>{c.createdAt.slice(0, 10)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {g.truncated ? <p>Only the first ten of a larger group are shown; merge these, then look again.</p> : null}
            <button type="button" className="btn" disabled={busy} onClick={() => void mergeGroup(gi)}>Merge Into the One I Am Keeping</button>
          </fieldset>
        ))}
      </section>
    </div>
  );
}

function SkipList({ skips, hidden }: { skips: Skip[]; hidden: number }) {
  if (!skips.length) return null;
  const groups = groupSkips(skips);
  return (
    <details className="crm-import-skips" open>
      <summary>{skips.length + hidden} skipped, and why</summary>
      <ul>
        {groups.map((g) => (
          <li key={g.reason}>{g.count} {g.count === 1 ? 'line' : 'lines'}: {g.reason} (line{g.count === 1 ? '' : 's'} {g.lines.slice(0, 8).join(', ')}{g.count > 8 ? ', …' : ''})</li>
        ))}
      </ul>
      {hidden ? <p>{hidden} more skipped lines are not listed.</p> : null}
    </details>
  );
}
