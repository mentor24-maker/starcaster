import React, { useCallback, useEffect, useRef, useState } from 'react';
import { end, errorText, failed } from '../admin-messages';
import { confirmDialog } from '../admin-dialog';

/**
 * CRM › Follow-ups (SC-1142, CRM overhaul 4 of 7). "What do I owe": every open
 * follow-up task of the open CRM list, overdue ones first and in red, then
 * today, then later. Add one to a contact with a due day and who it is for;
 * tick it off and it is written onto the contact's History (SC-1140).
 *
 * A React island mounted into #crmTasksReactRoot by react-entry.js; the vanilla
 * CRM screen (public/js/crm.js) announces the open CRM list with the
 * `crm:tasks-opened` window event. Data: /api/crm/tasks (routes/crmTasks.js).
 *
 * Empty is always explained, and a failed change says so and shows what the
 * server kept, never what was clicked (landmine 17).
 */

export const TASKS_OPENED_EVENT = 'crm:tasks-opened';

export type Task = {
  id: string;
  crmContactId: string;
  title: string;
  dueDate: string; // a calendar day, YYYY-MM-DD
  assignedTo: string;
  status: 'open' | 'done';
  source: string;
};
export type Person = { id: string; label: string; email: string };
export type TaskData = {
  tasks: Task[];
  contacts: Person[];
  me: string;
  settings: { bookingFollowUpDays: number } | null;
  settingsError?: string;
  cappedOpen?: boolean;
  cappedDone?: boolean;
};
export type FormRow = { id: string; name: string; handling?: Record<string, unknown> };

type ApiFn = (path: string, options?: Record<string, unknown>) => Promise<{ data?: unknown }>;

function getApi(): ApiFn | null {
  const app = (window as unknown as { App?: { api?: ApiFn } }).App;
  return typeof app?.api === 'function' ? app.api : null;
}

/** The reader's own calendar day, YYYY-MM-DD (never the server's, which may already be tomorrow). */
export function localToday(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${m}-${d}`;
}

export type Buckets = { overdue: Task[]; today: Task[]; upcoming: Task[] };

/**
 * Open tasks sorted into overdue / due today / later, each in due-day order. A
 * task that is done is never in a bucket. `mine` keeps only tasks for that
 * address, plus tasks for nobody in particular (those are everyone's).
 */
export function bucketTasks(tasks: Task[], today: string, mine = ''): Buckets {
  const out: Buckets = { overdue: [], today: [], upcoming: [] };
  const me = mine.trim().toLowerCase();
  for (const t of tasks) {
    if (t.status !== 'open') continue;
    if (me) {
      const who = t.assignedTo.trim().toLowerCase();
      if (who && who !== me) continue;
    }
    if (t.dueDate < today) out.overdue.push(t);
    else if (t.dueDate === today) out.today.push(t);
    else out.upcoming.push(t);
  }
  const byDay = (a: Task, b: Task) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title);
  out.overdue.sort(byDay); out.today.sort(byDay); out.upcoming.sort(byDay);
  return out;
}

/** How late, in words: "1 day overdue", "5 days overdue". */
export function overdueWords(dueDate: string, today: string): string {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86400000);
  if (!Number.isFinite(days) || days <= 0) return '';
  return `${days} day${days === 1 ? '' : 's'} overdue`;
}

export function dueWords(dueDate: string): string {
  const ms = Date.parse(`${dueDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return dueDate;
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Why the list is empty, in words: an empty list that does not say why reads as a broken one. */
export function emptyMessage(data: TaskData, mine: boolean): string {
  const open = data.tasks.filter((t) => t.status === 'open');
  if (!open.length) {
    if (!data.contacts.length) return 'Nothing to follow up: this CRM has no contacts yet. Add a contact first, then a follow-up for them.';
    return 'Nothing to follow up: no open follow-ups. Add one below, or turn on automatic follow-ups for a form or a booking.';
  }
  if (mine) return `No follow-ups are for you or for nobody in particular. ${open.length} open follow-up${open.length === 1 ? ' is' : 's are'} for someone else: choose "Everyone" to see ${open.length === 1 ? 'it' : 'them'}.`;
  return '';
}

function nameOf(people: Person[], id: string): string {
  const p = people.find((x) => x.id === id);
  return p ? p.label : 'a contact that no longer exists';
}

export default function CrmTasksPanel() {
  const [configId, setConfigId] = useState<string | null>(null);
  const [data, setData] = useState<TaskData | null>(null);
  const [forms, setForms] = useState<FormRow[]>([]);
  const [formsError, setFormsError] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [openCount, setOpenCount] = useState(0);
  const [onlyMine, setOnlyMine] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [contact, setContact] = useState('');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [who, setWho] = useState('');
  const current = useRef<string | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ configId?: string | null }>).detail?.configId || null;
      current.current = id;
      setData(null);
      setForms([]);
      setFormsError('');
      setError('');
      setConfigId(id);
      setOpenCount((n) => n + 1);
    };
    window.addEventListener(TASKS_OPENED_EVENT, onOpen);
    return () => window.removeEventListener(TASKS_OPENED_EVENT, onOpen);
  }, []);

  const load = useCallback(async (id: string) => {
    const api = getApi();
    if (!api) { setError('The app is not ready, so follow-ups cannot load. Reload the page.'); return; }
    setLoading(true);
    try {
      const res = await api(`/api/crm/tasks?configId=${encodeURIComponent(id)}`);
      if (current.current === id) { setData(res.data as TaskData); setError(''); }
      try {
        const f = await api(`/api/crm/forms?configId=${encodeURIComponent(id)}`);
        if (current.current === id) { setForms(Array.isArray(f.data) ? (f.data as FormRow[]) : []); setFormsError(''); }
      } catch (err) {
        // The rest of the screen still works, but say why the forms are missing.
        if (current.current === id) { setForms([]); setFormsError((err as Error)?.message || 'The forms could not be loaded.'); }
      }
    } catch (err) {
      if (current.current === id) setError((err as Error)?.message || 'Follow-ups could not be loaded.');
    } finally {
      if (current.current === id) setLoading(false);
    }
  }, []);

  useEffect(() => { if (configId) void load(configId); }, [configId, openCount, load]);

  /** Run a change, then re-read so the screen shows what the server kept. */
  const act = async (path: string, options: Record<string, unknown>, failure: string): Promise<boolean> => {
    const api = getApi();
    if (!api || !configId) return false;
    setError('');
    const actionId = `crm-tasks:${String(options.method || 'GET')} ${path}`;
    end(actionId); // trying the same thing again clears its old error
    try {
      await api(path, options);
      if (current.current === configId) await load(configId);
      return true;
    } catch (err) {
      if (current.current === configId) {
        const message = (err as Error)?.message || failure;
        await load(configId);
        // The strip says it and keeps it; the in-panel line is only the
        // fallback if the strip is not there (SC-1178).
        if (current.current === configId && !failed(actionId, message)) setError(message);
      }
      return false;
    }
  };

  const addTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contact || !title.trim() || !due || !configId) return;
    const ok = await act('/api/crm/tasks', {
      method: 'POST',
      body: JSON.stringify({ crmConfigId: configId, crmContactId: contact, title: title.trim(), dueDate: due, assignedTo: who.trim() }),
    }, 'The follow-up could not be added.');
    if (ok) { setTitle(''); setDue(''); }
  };

  const tick = (t: Task, done: boolean) => act(`/api/crm/tasks/${encodeURIComponent(t.id)}`, { method: 'PATCH', body: JSON.stringify({ done }) }, 'The follow-up could not be updated.');

  const remove = async (t: Task) => {
    const who = data?.contacts.find((c) => c.id === t.crmContactId)?.label;
    if (!(await confirmDialog({ title: 'Remove follow-up', message: `Remove the follow-up "${t.title || 'this follow-up'}"${who ? ` for ${who}` : ''}? The contact stays in the CRM.`, confirmLabel: 'Remove follow-up' }))) return;
    await act(`/api/crm/tasks/${encodeURIComponent(t.id)}`, { method: 'DELETE' }, 'The follow-up could not be removed.');
  };

  const setBookingDays = async (days: number) => {
    if (!configId) return;
    await act('/api/crm/tasks/settings', { method: 'PUT', body: JSON.stringify({ crmConfigId: configId, bookingFollowUpDays: days }) }, 'The setting could not be saved.');
  };

  const setFormDays = async (form: FormRow, days: number) => {
    await act(`/api/crm/forms/${encodeURIComponent(form.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ handling: { followUpDays: days } }), // only this setting: the others stay as the server holds them
    }, 'The form could not be updated.');
  };

  if (!configId) return null;

  const today = localToday();
  const buckets = data ? bucketTasks(data.tasks, today, onlyMine ? data.me : '') : { overdue: [], today: [], upcoming: [] };
  const shown = buckets.overdue.length + buckets.today.length + buckets.upcoming.length;
  const empty = data && !shown ? emptyMessage(data, onlyMine) : '';
  const done = data ? data.tasks.filter((t) => t.status === 'done').sort((a, b) => b.dueDate.localeCompare(a.dueDate)) : [];

  const row = (t: Task, late: boolean) => (
    <li key={t.id} className={`crm-task${late ? ' crm-task-late' : ''}`}>
      <label className="crm-task-main">
        <input type="checkbox" className="crm-task-tick" checked={t.status === 'done'} onChange={(e) => void tick(t, e.target.checked)} aria-label={`Mark done: ${t.title}`} />
        <span><strong>{t.title}</strong> <span className="meta">for {nameOf(data!.contacts, t.crmContactId)}</span></span>
      </label>
      <div className="meta">
        {late ? <span className="crm-task-late-tag">{overdueWords(t.dueDate, today)} · </span> : null}
        Due {dueWords(t.dueDate)}{t.assignedTo ? ` · for ${t.assignedTo}` : ''}{t.source && t.source !== 'By hand' ? ` · added by ${t.source}` : ''}
      </div>
      <button type="button" className="btn btn-danger btn-sm" onClick={() => void remove(t)}>Remove</button>
    </li>
  );

  const section = (label: string, list: Task[], late = false) => (list.length ? (
    <section className="crm-tasks-group" aria-label={label}>
      <h4 className={late ? 'crm-task-late-tag' : undefined}>{label} <span className="meta">{list.length}</span></h4>
      <ul className="crm-tasks-list">{list.map((t) => row(t, late))}</ul>
    </section>
  ) : null);

  return (
    <div className="crm-tasks">
      {error ? <p role="alert" className="crm-tasks-error">{error}</p> : null}
      {loading && !data ? <p className="meta">Loading follow-ups…</p> : null}
      {data ? (
        <>
          {data.cappedOpen ? <p role="alert" className="crm-tasks-error"><strong>Only the first 2000 open follow-ups are shown.</strong> Later ones are not on this screen until some are finished or removed.</p> : null}
          {buckets.overdue.length ? <p role="alert" className="crm-tasks-error"><strong>{buckets.overdue.length} overdue.</strong> These leads were promised a follow-up by a day that has passed.</p> : null}
          <div className="crm-tasks-filter sc-radio-group" role="radiogroup" aria-label="Whose follow-ups to show">
            <label className="sc-radio-option"><input type="radio" name="crm-tasks-who" checked={!onlyMine} onChange={() => setOnlyMine(false)} /> <span className="sc-radio-label">Everyone</span></label>
            <label className="sc-radio-option"><input type="radio" name="crm-tasks-who" checked={onlyMine} onChange={() => setOnlyMine(true)} disabled={!data.me} /> <span className="sc-radio-label">Just Me{data.me ? ` (${data.me}) and unassigned` : ''}</span></label>
          </div>
          {empty ? <p className="meta">{empty}</p> : null}
          {section('Overdue', buckets.overdue, true)}
          {section('Due today', buckets.today)}
          {section('Coming up', buckets.upcoming)}

          <form onSubmit={addTask} className="crm-tasks-add">
            <label className="crm-tasks-field">Contact <select value={contact} onChange={(e) => setContact(e.target.value)}>
              <option value="">{data.contacts.length ? 'Choose a contact…' : 'This CRM has no contacts'}</option>
              {data.contacts.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select></label>
            <label className="crm-tasks-field">What to Do <input type="text" placeholder="e.g. Call Maria back" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label className="crm-tasks-field">Due Date <input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
            <label className="crm-tasks-field">Who It Is For <input type="text" placeholder={data.me ? `e.g. ${data.me}` : 'An email address'} maxLength={200} value={who} onChange={(e) => setWho(e.target.value)} /></label>
            <button type="submit" className="btn btn-sm" disabled={!contact || !title.trim() || !due}>Add Follow-up</button>
          </form>

          {data.cappedDone ? <p className="meta">Only the 500 most recently due finished follow-ups are listed.</p> : null}
          <p><button type="button" className="btn btn-sm" onClick={() => setShowDone((v) => !v)}>{showDone ? 'Hide' : 'Show'} Done ({done.length})</button></p>
          {showDone ? (done.length ? (
            <ul className="crm-tasks-list">
              {done.map((t) => (
                <li key={t.id} className="crm-task crm-task-done">
                  <label className="crm-task-main">
                    <input type="checkbox" className="crm-task-tick" checked onChange={() => void tick(t, false)} aria-label={`Reopen: ${t.title}`} />
                    <span><s>{t.title}</s> <span className="meta">for {nameOf(data.contacts, t.crmContactId)}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          ) : <p className="meta">No follow-up has been ticked off yet.</p>) : null}

          <h4>Add follow-ups automatically</h4>
          <p className="meta">Anyone who sends a form or books a meeting can get a follow-up added by itself, due this many days later. 0 means none. A contact who already has an open follow-up from the same form or from bookings is not given a second one.</p>
          {data.settings ? (
            <p>
              <label>After a Booking, Follow Up In{' '}
                <select aria-label="Days after a booking" value={data.settings.bookingFollowUpDays} onChange={(e) => void setBookingDays(Number(e.target.value))}>
                  {[0, 1, 2, 3, 5, 7, 14, 30].concat([0, 1, 2, 3, 5, 7, 14, 30].includes(data.settings.bookingFollowUpDays) ? [] : [data.settings.bookingFollowUpDays]).map((n) => <option key={n} value={n}>{n === 0 ? 'No follow-up' : `${n} day${n === 1 ? '' : 's'}`}</option>)}
                </select>
              </label>{' '}<span className="meta">counted from the day of the meeting</span>
            </p>
          ) : <p role="alert" className="crm-tasks-error">The booking setting could not be read{data.settingsError ? `: ${data.settingsError}` : ''}.</p>}
          {formsError ? <p className="meta" role="alert">The forms could not be loaded ({formsError}), so their follow-up settings are not shown. Reload to try again.</p> : forms.length === 0 ? <p className="meta">This CRM has no forms yet, so nothing is added from a form.</p> : (
            <ul className="crm-tasks-forms">
              {forms.map((f) => {
                const days = Number((f.handling as { followUpDays?: number } | undefined)?.followUpDays || 0);
                return (
                  <li key={f.id}>
                    <label>
                      <span>{f.name || 'An unnamed form'}</span>{' '}
                      <select aria-label={`Days until a follow-up after ${f.name || 'an unnamed form'}`} value={days} onChange={(e) => void setFormDays(f, Number(e.target.value))}>
                        {[0, 1, 2, 3, 5, 7, 14, 30].concat([0, 1, 2, 3, 5, 7, 14, 30].includes(days) ? [] : [days]).map((n) => <option key={n} value={n}>{n === 0 ? 'No follow-up' : `${n} day${n === 1 ? '' : 's'}`}</option>)}
                      </select>
                    </label>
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
