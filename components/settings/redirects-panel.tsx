import React, { useCallback, useEffect, useState } from 'react';
import { PROJECT_EDITOR_OPENED_EVENT } from './project-share-panel';

/**
 * Settings › Projects › (a project) › Redirects: the project's "old address ->
 * new page" pairs (SC-958). Stored and served by SC-957
 * (routes/projectRedirects.js); nothing is validated here, because the server
 * names the address and the cause in each refusal and this panel shows that
 * sentence verbatim next to the row it belongs to.
 *
 * A React island in the frozen vanilla project screen, mounted into
 * #projectRedirectsReactRoot by react-entry.js. Folds like the other sections
 * (a native <details>, SC-956). Like the Share with panel it learns which
 * project is open from PROJECT_EDITOR_OPENED_EVENT.
 */

export type RedirectRow = { id: string; from: string; to: string };
export type RedirectsState = {
  redirects: RedirectRow[];
  canEdit: boolean;
  pages: string[];
  posts: string[];
  domain: string;
  /** The page / post lists could not be read: the destination is typed. */
  destinationsFailed: boolean;
};

export const EMPTY_STATE: RedirectsState = {
  redirects: [], canEdit: false, pages: [], posts: [], domain: '', destinationsFailed: false,
};

function getApp(): any {
  return (window as unknown as { App?: any }).App;
}

function sessionProjectId(): string {
  const app = getApp();
  return typeof app?.projectContext?.getSessionProjectId === 'function'
    ? String(app.projectContext.getSessionProjectId() || '').trim()
    : String(app?.state?.currentProjectId || '').trim();
}

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function textList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(text).filter(Boolean) : [];
}

/** The server's answer, read defensively: a missing `canEdit` is read-only. */
export function readRedirectsState(body: any): RedirectsState {
  const data = body?.data ?? body ?? {};
  const redirects: RedirectRow[] = Array.isArray(data.redirects)
    ? data.redirects
      .map((r: any) => ({ id: text(r?.id), from: text(r?.from), to: text(r?.to) }))
      .filter((r: RedirectRow) => r.id && r.from)
    : [];
  return {
    redirects,
    canEdit: data.canEdit === true,
    pages: textList(data.destinations?.pages),
    posts: textList(data.destinations?.posts),
    domain: text(data.domain),
    destinationsFailed: data.destinations?.readFailed === true,
  };
}

/** What the destination box offers: pages by their address, and blog posts at
 *  the address a post is really opened at (not /<slug>, which is blank). */
export function destinationOptions(state: Pick<RedirectsState, 'pages' | 'posts'>): { value: string; label: string }[] {
  return [
    ...state.pages.map((slug) => ({ value: `/${slug === 'home' ? '' : slug}`, label: slug === 'home' ? 'Home page' : `Page: ${slug}` })),
    ...state.posts.map((slug) => ({ value: `/blog-post?post=${slug}`, label: `Blog post: ${slug}` })),
  ];
}

/** Where the "Test" link goes: the old address on the project's own domain. */
export function testUrl(domain: string, from: string): string {
  const host = text(domain).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return host ? `https://${host}${from}` : '';
}

export const EMPTY_SENTENCE = 'This site has no redirects yet. Add an old address that visitors still arrive at.';

type ViewProps = {
  state: RedirectsState;
  loadError?: string;
  /** Tests only: start open (the panel itself starts open too). */
  open?: boolean;
  busy?: boolean;
  addFrom?: string;
  addTo?: string;
  addError?: string;
  editingId?: string;
  editFrom?: string;
  editTo?: string;
  /** A refusal, shown on the row it belongs to. */
  rowErrors?: Record<string, string>;
  warnings?: string[];
  confirmingId?: string;
  onAddFrom?: (v: string) => void;
  onAddTo?: (v: string) => void;
  onAdd?: () => void;
  onEdit?: (row: RedirectRow) => void;
  onEditFrom?: (v: string) => void;
  onEditTo?: (v: string) => void;
  onSaveEdit?: () => void;
  onCancelEdit?: () => void;
  onAskRemove?: (id: string) => void;
  onCancelRemove?: () => void;
  onRemove?: (id: string) => void;
};

/** The section, from props alone, so every sentence is testable without a
 *  browser (redirects-panel.test.tsx). */
export function RedirectsView(props: ViewProps) {
  const { state, loadError, busy } = props;
  const options = destinationOptions(state);
  const locked = !state.canEdit || Boolean(busy);
  const count = state.redirects.length;
  const summary = loadError
    ? 'Could not read redirects'
    : `${count} ${count === 1 ? 'redirect' : 'redirects'}`;

  return (
    <details className="card settings-fold redirects-card" open={props.open ?? true}>
      <summary className="settings-fold-summary">
        <span className="project-details-section-heading settings-fold-heading">Redirects</span>
        <span className="meta redirects-summary">{summary}</span>
        <span className="settings-fold-chevron" aria-hidden="true" />
      </summary>
      <div className="settings-fold-body">
        {loadError ? (
          <p className="meta redirects-error" role="alert">{loadError}</p>
        ) : (
          <>
            <p className="meta">
              When a visitor opens an old address, send them to the right page instead of a blank one.
              Changes are live within a minute; no deploy.
            </p>
            {!state.canEdit && <p className="meta">Only a project owner or admin can change redirects.</p>}
            {state.destinationsFailed && (
              <p className="meta">The list of pages and blog posts could not be read, so type the new page's address.</p>
            )}

            {count === 0 ? (
              <p className="meta redirects-empty">{EMPTY_SENTENCE}</p>
            ) : (
              <ul className="redirects-list">
                {state.redirects.map((row) => {
                  const editing = props.editingId === row.id;
                  const error = props.rowErrors?.[row.id];
                  const url = testUrl(state.domain, row.from);
                  return (
                    <li key={row.id} className="redirects-row" data-redirect-id={row.id}>
                      {editing ? (
                        <div className="redirects-edit">
                          <input
                            aria-label="Old address"
                            value={props.editFrom ?? row.from}
                            onChange={(e) => props.onEditFrom?.(e.target.value)}
                          />
                          <span aria-hidden="true">→</span>
                          <input
                            aria-label="New page"
                            list="redirectsDestinations"
                            value={props.editTo ?? row.to}
                            onChange={(e) => props.onEditTo?.(e.target.value)}
                          />
                          <button type="button" className="btn btn-save" disabled={locked} onClick={props.onSaveEdit}>Save</button>
                          <button type="button" className="btn" onClick={props.onCancelEdit}>Cancel</button>
                        </div>
                      ) : (
                        <div className="redirects-pair">
                          <code>{row.from}</code> <span aria-hidden="true">→</span> <code>{row.to}</code>
                          {url && (
                            <a className="redirects-test" href={url} target="_blank" rel="noopener noreferrer">Test</a>
                          )}
                          {state.canEdit && props.confirmingId === row.id ? (
                            <span className="redirects-confirm">
                              Remove the redirect from {row.from}? Visitors to it will see a blank page again.{' '}
                              <button type="button" className="btn btn-danger" disabled={locked} onClick={() => props.onRemove?.(row.id)}>Remove</button>
                              <button type="button" className="btn" onClick={props.onCancelRemove}>Keep</button>
                            </span>
                          ) : (
                            state.canEdit && (
                              <span className="redirects-actions">
                                <button type="button" className="btn" disabled={locked} onClick={() => props.onEdit?.(row)}>Edit</button>
                                <button type="button" className="btn btn-danger" disabled={locked} onClick={() => props.onAskRemove?.(row.id)}>Remove</button>
                              </span>
                            )
                          )}
                        </div>
                      )}
                      {error && <p className="meta redirects-error" role="alert">{error}</p>}
                    </li>
                  );
                })}
              </ul>
            )}

            {state.canEdit && (
              <div className="redirects-add">
                <input
                  aria-label="Old address"
                  placeholder="/old-address"
                  value={props.addFrom ?? ''}
                  disabled={locked}
                  onChange={(e) => props.onAddFrom?.(e.target.value)}
                />
                <span aria-hidden="true">→</span>
                <input
                  aria-label="New page"
                  placeholder="/new-page (pick or type)"
                  list="redirectsDestinations"
                  value={props.addTo ?? ''}
                  disabled={locked}
                  onChange={(e) => props.onAddTo?.(e.target.value)}
                />
                <button type="button" className="btn btn-save" disabled={locked} onClick={props.onAdd}>Add Redirect</button>
              </div>
            )}
            {props.addError && <p className="meta redirects-error" role="alert">{props.addError}</p>}
            {(props.warnings || []).map((w) => (
              <p key={w} className="meta redirects-warning" role="status">{w}</p>
            ))}
            <datalist id="redirectsDestinations">
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </datalist>
          </>
        )}
      </div>
    </details>
  );
}

export default function RedirectsPanel() {
  const [projectId, setProjectId] = useState(() => sessionProjectId());
  const [opened, setOpened] = useState(0);
  const [state, setState] = useState<RedirectsState>(EMPTY_STATE);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [addFrom, setAddFrom] = useState('');
  const [addTo, setAddTo] = useState('');
  const [addError, setAddError] = useState('');
  const [editingId, setEditingId] = useState('');
  const [editFrom, setEditFrom] = useState('');
  const [editTo, setEditTo] = useState('');
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [warnings, setWarnings] = useState<string[]>([]);
  const [confirmingId, setConfirmingId] = useState('');

  useEffect(() => {
    const onOpened = (event: Event) => {
      const id = text((event as CustomEvent)?.detail?.projectId);
      if (!id) return;
      setProjectId(id);
      setOpened((n) => n + 1);
    };
    document.addEventListener(PROJECT_EDITOR_OPENED_EVENT, onOpened);
    return () => document.removeEventListener(PROJECT_EDITOR_OPENED_EVENT, onOpened);
  }, []);

  const base = (id: string) => `/api/projects/${encodeURIComponent(id)}/redirects`;

  const load = useCallback(async (id: string) => {
    const app = getApp();
    if (!id) return;
    if (typeof app?.api !== 'function') {
      setLoadError('The admin app has not finished loading. Reload the page and try again.');
      return;
    }
    setLoadError('');
    try {
      setState(readRedirectsState(await app.api(base(id))));
    } catch (err) {
      setState(EMPTY_STATE);
      setLoadError(`Could not read this project's redirects: ${(err as Error)?.message || 'unknown error'}`);
    }
  }, []);

  useEffect(() => {
    setAddFrom(''); setAddTo(''); setAddError(''); setEditingId(''); setRowErrors({});
    setWarnings([]); setConfirmingId('');
    setState(EMPTY_STATE);
    void load(projectId);
  }, [projectId, opened, load]);

  /** Runs one write, then re-reads what is stored. Returns the server's reply
   *  or null; a refusal's sentence goes through `onError`. */
  const write = useCallback(async (path: string, options: any, onError: (m: string) => void) => {
    const app = getApp();
    if (typeof app?.api !== 'function') return null;
    setBusy(true);
    try {
      const reply = await app.api(path, options);
      await load(projectId);
      return reply;
    } catch (err) {
      onError((err as Error)?.message || 'The redirect was not saved.');
      return null;
    } finally {
      setBusy(false);
    }
  }, [projectId, load]);

  const warningsOf = (reply: any): string[] => textList((reply?.data ?? reply)?.warnings);

  const add = async () => {
    setAddError(''); setWarnings([]);
    const reply = await write(base(projectId), { method: 'POST', body: JSON.stringify({ from: addFrom, to: addTo }) }, setAddError);
    if (reply) { setAddFrom(''); setAddTo(''); setWarnings(warningsOf(reply)); }
  };

  const saveEdit = async () => {
    const id = editingId;
    setRowErrors((e) => ({ ...e, [id]: '' })); setWarnings([]);
    const reply = await write(`${base(projectId)}/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify({ from: editFrom, to: editTo }) },
      (m) => setRowErrors((e) => ({ ...e, [id]: m })));
    if (reply) { setEditingId(''); setWarnings(warningsOf(reply)); }
  };

  const remove = async (id: string) => {
    const reply = await write(`${base(projectId)}/${encodeURIComponent(id)}`, { method: 'DELETE' },
      (m) => setRowErrors((e) => ({ ...e, [id]: m })));
    if (reply) setConfirmingId('');
  };

  return (
    <RedirectsView
      state={state}
      loadError={loadError}
      busy={busy}
      addFrom={addFrom}
      addTo={addTo}
      addError={addError}
      editingId={editingId}
      editFrom={editFrom}
      editTo={editTo}
      rowErrors={rowErrors}
      warnings={warnings}
      confirmingId={confirmingId}
      onAddFrom={setAddFrom}
      onAddTo={setAddTo}
      onAdd={add}
      onEdit={(row) => { setEditingId(row.id); setEditFrom(row.from); setEditTo(row.to); setConfirmingId(''); }}
      onEditFrom={setEditFrom}
      onEditTo={setEditTo}
      onSaveEdit={saveEdit}
      onCancelEdit={() => setEditingId('')}
      onAskRemove={setConfirmingId}
      onCancelRemove={() => setConfirmingId('')}
      onRemove={remove}
    />
  );
}
