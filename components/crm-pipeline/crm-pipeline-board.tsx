import React, { useCallback, useEffect, useRef, useState } from 'react';
import { end, endAll, failed } from '../admin-messages';
import { confirmDialog, promptDialog } from '../admin-dialog';

/**
 * CRM › Pipeline (SC-1141, CRM overhaul 3 of 7). A board of columns ("stages")
 * and cards ("deals"): follow a lead from first contact to won or lost. Drag a
 * card to another column, or pick a column from the card's own menu (the
 * keyboard way). Every move is written onto the contact's History (SC-1140).
 *
 * A React island mounted into #crmPipelineReactRoot by react-entry.js; the
 * vanilla CRM screen (public/js/crm.js) announces the open CRM list with the
 * `crm:pipeline-opened` window event. Data: /api/crm/pipeline (routes/crmPipeline.js).
 *
 * Empty is always explained, and a failed move says so and puts the card back:
 * the screen shows what the server kept, never what was dragged (landmine 17).
 */

export const PIPELINE_OPENED_EVENT = 'crm:pipeline-opened';

export type Stage = { id: string; name: string; position: number; outcome: 'open' | 'won' | 'lost' };
export type Deal = { id: string; crmContactId: string; stageId: string; title: string; updatedAt: string };
export type Person = { id: string; label: string; email: string };
export type Board = { stages: Stage[]; deals: Deal[]; contacts: Person[] };
export type FormRow = { id: string; name: string; handling?: Record<string, unknown> };

type ApiFn = (path: string, options?: Record<string, unknown>) => Promise<{ data?: unknown }>;

function getApi(): ApiFn | null {
  const app = (window as unknown as { App?: { api?: ApiFn } }).App;
  return typeof app?.api === 'function' ? app.api : null;
}

/** Cards grouped by column, in the column order; a card whose column is gone is returned apart, never dropped. */
export function groupDeals(stages: Stage[], deals: Deal[]): { byStage: Record<string, Deal[]>; orphans: Deal[] } {
  const byStage: Record<string, Deal[]> = {};
  for (const s of stages) byStage[s.id] = [];
  const orphans: Deal[] = [];
  for (const d of deals) {
    if (byStage[d.stageId]) byStage[d.stageId].push(d);
    else orphans.push(d);
  }
  return { byStage, orphans };
}

/** Every contact can be added again: one person can have several deals, told apart by title. */
export function contactsNotOnBoard(contacts: Person[], _deals: Deal[]): Person[] {
  return contacts;
}

export function emptyBoardMessage(board: Board): string {
  if (board.deals.length) return '';
  if (!board.contacts.length) return 'No cards yet, and this CRM has no contacts to put on the board. New contacts from a form or a booking land in the first column by themselves.';
  return 'No cards yet. Add a contact below, or wait for the next form or booking: new contacts land in the first column by themselves.';
}

function nameOf(people: Person[], id: string): string {
  const p = people.find((x) => x.id === id);
  return p ? p.label : 'a contact that no longer exists';
}

export default function CrmPipelineBoard() {
  const [configId, setConfigId] = useState<string | null>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [forms, setForms] = useState<FormRow[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [openCount, setOpenCount] = useState(0);
  const [addContact, setAddContact] = useState('');
  const [addTitle, setAddTitle] = useState('');
  const [newStage, setNewStage] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const current = useRef<string | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ configId?: string | null }>).detail?.configId || null;
      endAll('crm-pipeline:');
      current.current = id;
      setBoard(null);
      setError('');
      setNotice('');
      setConfigId(id);
      setOpenCount((n) => n + 1);
    };
    // Leaving the board, or switching client, takes back its messages: a failed
    // move must not follow the person onto the Find tab (SC-1182).
    const clear = () => endAll('crm-pipeline:');
    const LEAVING = ['crm:find-opened', 'crm:tasks-opened', 'crm:import-opened', 'crm:contact-opened'];
    // Every tab switch says which panel is now showing; any panel but this one
    // means the board was left, including Contacts, Forms, Field Config and Activity.
    const onShown = (e: Event) => {
      if ((e as CustomEvent<{ panelId?: string }>).detail?.panelId !== 'crmPipelinePanel') clear();
    };
    window.addEventListener('crm:panel-shown', onShown);
    window.addEventListener(PIPELINE_OPENED_EVENT, onOpen);
    LEAVING.forEach((n) => window.addEventListener(n, clear));
    return () => {
      window.removeEventListener('crm:panel-shown', onShown);
      window.removeEventListener(PIPELINE_OPENED_EVENT, onOpen);
      LEAVING.forEach((n) => window.removeEventListener(n, clear));
      clear();
    };
  }, []);

  const load = useCallback(async (id: string) => {
    const api = getApi();
    if (!api) { setError('The app is not ready, so the board cannot load. Reload the page.'); return; }
    setLoading(true);
    try {
      const res = await api(`/api/crm/pipeline?configId=${encodeURIComponent(id)}`);
      if (current.current === id) { setBoard(res.data as Board); setError(''); }
      try {
        const f = await api(`/api/crm/forms?configId=${encodeURIComponent(id)}`);
        if (current.current === id) setForms(Array.isArray(f.data) ? (f.data as FormRow[]) : []);
      } catch { /* the form list is a convenience: the board still works without it */ }
    } catch (err) {
      if (current.current === id) setError((err as Error)?.message || 'The board could not be loaded.');
    } finally {
      if (current.current === id) setLoading(false);
    }
  }, []);

  useEffect(() => { if (configId) void load(configId); }, [configId, openCount, load]);

  /** Run a change, then re-read the board so the screen shows what the server kept. */
  const act = async (path: string, options: Record<string, unknown>, failure: string): Promise<{ data?: unknown } | null> => {
    const api = getApi();
    if (!api || !configId) return null;
    setError('');
    setNotice('');
    const actionId = `crm-pipeline:${String(options.method || 'GET')} ${path}`;
    end(actionId); // trying the same thing again clears its old error
    try {
      const res = await api(path, options);
      if (current.current === configId) await load(configId);
      return res;
    } catch (err) {
      if (current.current === configId) {
        const message = (err as Error)?.message || failure;
        await load(configId); // put the card back where the server has it
        // The strip says it and keeps it; the in-panel line is only the
        // fallback if the strip is not there (SC-1178).
        if (current.current === configId && !failed(actionId, message)) setError(message);
      }
      return null;
    }
  };

  const move = async (dealId: string, stageId: string) => {
    const deal = board?.deals.find((d) => d.id === dealId);
    if (!deal || deal.stageId === stageId) return;
    end(`crm-pipeline:history:${dealId}`); // a new move takes back the old History warning
    const res = await act(`/api/crm/pipeline/deals/${encodeURIComponent(dealId)}`, { method: 'PATCH', body: JSON.stringify({ stageId }) }, 'The card could not be moved.');
    const kept = (res?.data as { historyRecorded?: boolean } | undefined);
    if (res && kept && kept.historyRecorded === false) {
      const text = 'The card moved, but the move could not be written to the contact\'s History.';
      if (!failed(`crm-pipeline:history:${dealId}`, text)) setNotice(text);
    }
  };

  const addCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addContact || !configId) return;
    await act('/api/crm/pipeline/deals', { method: 'POST', body: JSON.stringify({ crmConfigId: configId, crmContactId: addContact, title: addTitle.trim() }) }, 'The card could not be added.');
    setAddContact('');
    setAddTitle('');
  };

  const addColumn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStage.trim() || !configId) return;
    const res = await act('/api/crm/pipeline/stages', { method: 'POST', body: JSON.stringify({ crmConfigId: configId, name: newStage }) }, 'The column could not be added.');
    if (res) setNewStage('');
  };

  const renameColumn = async (stage: Stage) => {
    const name = await promptDialog({ title: 'Rename column', label: 'Column name', value: stage.name, confirmLabel: 'Rename column', tone: 'save' });
    if (name === null || !name.trim() || name.trim() === stage.name) return;
    await act(`/api/crm/pipeline/stages/${encodeURIComponent(stage.id)}`, { method: 'PATCH', body: JSON.stringify({ name }) }, 'The column could not be renamed.');
  };

  const deleteColumn = async (stage: Stage) => {
    if (!(await confirmDialog({ title: 'Delete column', message: `Delete the column "${stage.name}"? Cards must be moved out first.`, confirmLabel: 'Delete column' }))) return;
    await act(`/api/crm/pipeline/stages/${encodeURIComponent(stage.id)}`, { method: 'DELETE' }, 'The column could not be deleted.');
  };

  const removeCard = async (deal: Deal) => {
    if (!(await confirmDialog({ title: 'Remove card', message: `Take "${deal.title || 'this card'}" off the board? The contact stays in the CRM.`, confirmLabel: 'Remove card' }))) return;
    await act(`/api/crm/pipeline/deals/${encodeURIComponent(deal.id)}`, { method: 'DELETE' }, 'The card could not be removed.');
  };

  const setFormStage = async (form: FormRow, stageId: string) => {
    await act(`/api/crm/forms/${encodeURIComponent(form.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ handling: { pipelineStageId: stageId } }), // only the column: other settings stay as the server holds them
    }, 'The form could not be updated.');
  };

  if (!configId) return null;

  const stages = board ? [...board.stages].sort((a, b) => a.position - b.position) : [];
  const grouped = board ? groupDeals(stages, board.deals) : { byStage: {}, orphans: [] as Deal[] };
  const waiting = board ? contactsNotOnBoard(board.contacts, board.deals) : [];
  const empty = board ? emptyBoardMessage(board) : '';

  return (
    <div className="crm-pipeline">
      {error ? <p role="alert" className="crm-pipeline-error">{error}</p> : null}
      {notice ? <p className="meta">{notice}</p> : null}
      {loading && !board ? <p className="meta">Loading the board…</p> : null}
      {board ? (
        <>
          {empty ? <p className="meta">{empty}</p> : null}
          <div className="crm-pipeline-columns">
            {stages.map((stage) => (
              <section
                key={stage.id}
                className="crm-pipeline-column"
                data-outcome={stage.outcome}
                aria-label={stage.name}
                onDragOver={(e) => { if (dragId) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); const id = dragId; setDragId(null); if (id) void move(id, stage.id); }}
              >
                <div className="crm-pipeline-column-head">
                  <strong>{stage.name}</strong>
                  <span className="meta"> {grouped.byStage[stage.id]?.length || 0}</span>
                  <button type="button" className="btn crm-pipeline-small" onClick={() => void renameColumn(stage)} aria-label={`Rename ${stage.name}`}>Rename</button>
                  <button type="button" className="btn btn-danger crm-pipeline-small" onClick={() => void deleteColumn(stage)} aria-label={`Delete ${stage.name}`}>Delete</button>
                </div>
                {(grouped.byStage[stage.id] || []).map((deal) => (
                  <article
                    key={deal.id}
                    className="crm-pipeline-card"
                    draggable
                    onDragStart={(e) => {
                      // Firefox will not start a drag unless some data is set.
                      e.dataTransfer.setData('text/plain', deal.id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDragId(deal.id);
                    }}
                    onDragEnd={() => setDragId(null)}
                  >
                    <div><strong>{nameOf(board.contacts, deal.crmContactId)}</strong></div>
                    {deal.title ? <div className="meta">{deal.title}</div> : null}
                    <label className="crm-pipeline-move">
                      <span className="meta">Move to</span>
                      <select aria-label={`Move ${nameOf(board.contacts, deal.crmContactId)} to another column`} value={deal.stageId} onChange={(e) => void move(deal.id, e.target.value)}>
                        {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </label>
                    <button type="button" className="btn btn-danger crm-pipeline-small" onClick={() => void removeCard(deal)}>Remove</button>
                  </article>
                ))}
              </section>
            ))}
          </div>
          {grouped.orphans.length ? (
            <p role="alert" className="crm-pipeline-error">
              {grouped.orphans.length} card{grouped.orphans.length === 1 ? ' sits' : 's sit'} in a column that no longer exists, so {grouped.orphans.length === 1 ? 'it is' : 'they are'} not shown on the board.
            </p>
          ) : null}

          <form onSubmit={addCard} className="crm-pipeline-add">
            <select aria-label="Contact to add to the board" value={addContact} onChange={(e) => setAddContact(e.target.value)}>
              <option value="">{waiting.length ? 'Choose a contact…' : 'This CRM has no contacts to add'}</option>
              {waiting.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
            <input type="text" aria-label="Card title" placeholder="Title, e.g. Website redesign (optional)" maxLength={200} value={addTitle} onChange={(e) => setAddTitle(e.target.value)} />
            <button type="submit" className="btn" disabled={!addContact}>Add to First Column</button>
          </form>
          <form onSubmit={addColumn} className="crm-pipeline-add">
            <input type="text" aria-label="New column name" placeholder="New column name" maxLength={80} value={newStage} onChange={(e) => setNewStage(e.target.value)} />
            <button type="submit" className="btn" disabled={!newStage.trim()}>Add Column</button>
          </form>

          <h4>Where new leads land</h4>
          <p className="meta">A contact who sends one of these forms gets a card in the column chosen here. Bookings always land in the first column. A contact who is already on the board is not added again by a form or booking; add a second deal by hand above.</p>
          {forms.length === 0 ? <p className="meta">This CRM has no forms yet, so nothing lands on the board from a form.</p> : (
            <ul className="crm-pipeline-forms">
              {forms.map((f) => {
                const chosen = String((f.handling as { pipelineStageId?: string } | undefined)?.pipelineStageId || '');
                const missing = chosen && !stages.some((s) => s.id === chosen);
                return (
                  <li key={f.id}>
                    <label>
                      <span>{f.name || 'An unnamed form'}</span>{' '}
                      <select aria-label={`Column for new leads from ${f.name || 'an unnamed form'}`} value={missing ? '' : chosen} onChange={(e) => void setFormStage(f, e.target.value)}>
                        <option value="">First column</option>
                        {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </label>
                    {missing ? <span className="meta"> The column chosen earlier was deleted, so new leads go in the first column.</span> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : null}
    </div>
  );
}
