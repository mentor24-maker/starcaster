import React, { useCallback, useEffect, useRef, useState } from 'react';
import { done, end, errorText, failed } from '../admin-messages';
import { confirmDialog } from '../admin-dialog';

/**
 * CRM › Contact › History (SC-1140, CRM overhaul 2 of 7). One timeline per
 * contact, newest first: forms, bookings, emails and notes.
 * A React island mounted into #crmTimelineReactRoot by react-entry.js; the
 * vanilla contact screen (public/js/crm.js) announces the open contact with the
 * `crm:contact-opened` window event. Data: /api/crm/contacts/:id/timeline
 * (routes/crm.js over lib/crmContactTimeline.js).
 *
 * Empty is always explained, and a source that could not be read is named
 * (CLAUDE.md landmine 17).
 */

export const CONTACT_OPENED_EVENT = 'crm:contact-opened';

export type TimelineEvent = {
  id: string;
  type: string;
  at: string;
  title: string;
  detail?: string;
  link?: string;
  by?: string;
  startsAt?: string;
  startsAtJoin?: string;
  noteId?: string;
  deletable?: boolean;
};

export type TimelineSource = { key: string; label: string; ok: boolean; skipped?: boolean; error?: string; notSetUp?: boolean };

export type Timeline = { events: TimelineEvent[]; sources: TimelineSource[]; emptyReason: string; unsubscribed?: boolean | null; bounce?: EmailBounce | null; bounceChecked?: boolean; emailTemplates?: EmailTemplate[]; emailDesigns?: EmailDesign[] | null };

export type EmailBounce = { email: string; at: string; reason: string };

/** An email designed in the Builder (SC-1169). */
export type EmailDesign = { id: string; name: string; subject: string };

export type EmailTemplate = { id: string; name: string; subject: string; body: string };

export const NOTE_KINDS: Array<{ value: string; label: string }> = [
  { value: 'note', label: 'Note' },
  { value: 'call', label: 'Call' },
  { value: 'email_sent', label: 'Email sent' },
  { value: 'email_received', label: 'Email received' },
];

const TYPE_LABELS: Record<string, string> = {
  form: 'Form',
  booking: 'Meeting',
  email: 'Email',
  note: 'Note',
  call: 'Call',
  pipeline: 'Sales board',
  change: 'Change',
  task: 'Follow-up',
};

type ApiFn = (path: string, options?: Record<string, unknown>) => Promise<{ data?: unknown }>;

function getApi(): ApiFn | null {
  const app = (window as unknown as { App?: { api?: ApiFn } }).App;
  return typeof app?.api === 'function' ? app.api : null;
}

export function formatWhen(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** The title, with a meeting time written for a person (never the raw timestamp). */
export function eventTitle(ev: TimelineEvent): string {
  if (!ev.startsAt) return ev.title;
  const ms = Date.parse(ev.startsAt);
  return Number.isFinite(ms) ? `${ev.title}${ev.startsAtJoin || ' for '}${formatWhen(ev.startsAt)}` : ev.title;
}

/** Only http(s) addresses and site paths ("/contact-us") become links; anything else shows as text. */
export function safeHref(url: string | undefined): string {
  const u = String(url || '');
  return /^https?:\/\//i.test(u) || /^\/(?![/\\])/.test(u) ? u : '';
}

export function unreadSources(sources: TimelineSource[]): TimelineSource[] {
  return sources.filter((s) => !s.ok && !s.skipped);
}

export default function CrmTimelinePanel() {
  const [contactId, setContactId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [kind, setKind] = useState('note');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  // Email this contact (SC-1143). {{firstName}} blanks are filled in on the server.
  const [mailSubject, setMailSubject] = useState('');
  const [mailBody, setMailBody] = useState('');
  const [mailDesign, setMailDesign] = useState<EmailDesign | null>(null);
  const [mailSending, setMailSending] = useState(false);
  const [mailNote, setMailNote] = useState('');
  const [mailError, setMailError] = useState('');
  // The contact that is open RIGHT NOW. A slow reply for a contact that has since
  // been closed must not replace the one on screen.
  const openId = useRef<string | null>(null);
  // Counts every open event, so opening the contact that is already open
  // (list, then Edit again) still loads: the id alone would not change.
  const [openCount, setOpenCount] = useState(0);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ contactId?: string | null }>).detail?.contactId || null;
      setTimeline(null);
      setError('');
      setBody('');
      setKind('note');
      setMailSubject('');
      setMailBody('');
      setMailDesign(null); // a design chosen for one contact is never carried to the next
      setMailNote('');
      setMailError('');
      openId.current = id;
      setContactId(id);
      setOpenCount((n) => n + 1);
    };
    window.addEventListener(CONTACT_OPENED_EVENT, onOpen);
    return () => window.removeEventListener(CONTACT_OPENED_EVENT, onOpen);
  }, []);

  const load = useCallback(async (id: string) => {
    const api = getApi();
    if (!api) { setError('The app is not ready, so the history cannot load. Reload the page.'); return; }
    setLoading(true);
    setError('');
    try {
      const res = await api(`/api/crm/contacts/${encodeURIComponent(id)}/timeline`);
      if (openId.current === id) setTimeline(res.data as Timeline);
    } catch (err) {
      if (openId.current === id) setError((err as Error)?.message || 'The history could not be loaded.');
    } finally {
      if (openId.current === id) setLoading(false);
    }
  }, []);

  useEffect(() => { if (contactId) void load(contactId); }, [contactId, openCount, load]);

  const addNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const api = getApi();
    if (!api || !contactId) return;
    if (!body.trim()) { setError('Write something first: the entry is empty.'); return; }
    setSaving(true);
    setError('');
    end(`crm-timeline:note:${contactId}`);
    try {
      await api(`/api/crm/contacts/${encodeURIComponent(contactId)}/timeline/notes`, {
        method: 'POST',
        body: JSON.stringify({ kind, body }),
      });
      if (openId.current === contactId) {
        setBody('');
        await load(contactId);
      } // show what the server kept, not what was typed
    } catch (err) {
      // What was typed stays in the box: it is only cleared after a save succeeds.
      const text = errorText(err, 'The entry could not be saved. Your text is still here; press Add again.');
      if (openId.current === contactId && !failed(`crm-timeline:note:${contactId}`, text)) setError(text);
    } finally {
      setSaving(false);
    }
  };

  const pickTemplate = (id: string) => {
    const design = (timeline?.emailDesigns || []).find((x) => `design:${x.id}` === id);
    if (design) { setMailDesign(design); setMailSubject(design.subject); return; }
    const t = (timeline?.emailTemplates || []).find((x) => x.id === id);
    if (t) { setMailDesign(null); setMailSubject(t.subject); setMailBody(t.body); }
  };

  const sendMail = async (e: React.FormEvent) => {
    e.preventDefault();
    const api = getApi();
    if (!api || !contactId) return;
    setMailSending(true);
    setMailError('');
    setMailNote('');
    end(`crm-timeline:mail:${contactId}`);
    try {
      const res = await api(`/api/crm/contacts/${encodeURIComponent(contactId)}/email`, {
        method: 'POST',
        body: JSON.stringify(mailDesign ? { subject: mailSubject, designId: mailDesign.id } : { subject: mailSubject, body: mailBody }),
      });
      if (openId.current !== contactId) return;
      const data = (res.data || {}) as { logged?: boolean; logError?: string; tracked?: boolean; trackError?: string };
      setMailSubject('');
      setMailBody('');
      setMailDesign(null);
      const notes = [data.logged === false
        ? `The email was sent, but it could not be written to the history: ${data.logError || 'unknown reason'}.`
        : 'Email sent and added to the history.'];
      if (data.tracked === false) notes.push(`Its delivery record was not kept, so this page will not say whether it arrived: ${data.trackError || 'unknown reason'}.`);
      const mailText = notes.join(' ');
      const mailId = `crm-timeline:mail:${contactId}`;
      const complete = data.logged !== false && data.tracked !== false;
      const shown = complete ? done(mailId, mailText) : failed(mailId, mailText);
      if (!shown) setMailNote(mailText);
      await load(contactId);
    } catch (err) {
      const text = errorText(err, 'The email could not be sent. Your message is still here; press Send again.');
      if (openId.current === contactId && !failed(`crm-timeline:mail:${contactId}`, text)) setMailError(text);
    } finally {
      setMailSending(false);
    }
  };

  const removeNote = async (noteId: string) => {
    const api = getApi();
    if (!api || !contactId) return;
    const entry = timeline?.events.find((e) => e.noteId === noteId);
    const entryText = String(entry?.detail || entry?.title || '').trim();
    const entryName = entryText ? `"${entryText.length > 60 ? `${entryText.slice(0, 60)}…` : entryText}"` : 'this entry';
    if (!(await confirmDialog({ title: 'Delete entry', message: `Delete ${entryName}? This cannot be undone.`, confirmLabel: 'Delete entry' }))) return;
    end(`crm-timeline:delete:${noteId}`);
    try {
      await api(`/api/crm/contacts/${encodeURIComponent(contactId)}/timeline/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' });
      if (openId.current === contactId) await load(contactId);
    } catch (err) {
      const text = errorText(err, 'The entry could not be deleted. Press Delete again.');
      if (openId.current === contactId && !failed(`crm-timeline:delete:${noteId}`, text)) setError(text);
    }
  };

  if (!contactId) return null; // adding a new contact: there is no history yet

  const unread = timeline ? unreadSources(timeline.sources) : [];

  return (
    <div className="crm-timeline">
      <h3>History</h3>
      <form onSubmit={addNote} className="crm-timeline-add">
        <select aria-label="Kind of entry" value={kind} onChange={(e) => setKind(e.target.value)}>
          {NOTE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
        <textarea aria-label="What happened" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What happened with this person?" />
        <button type="submit" className="btn" disabled={saving}>{saving ? 'Saving…' : 'Add to History'}</button>
      </form>
      {error ? <p role="alert" className="crm-timeline-error">{error}</p> : null}
      <h3>Email this contact</h3>
      {timeline && timeline.unsubscribed === true ? (
        <p className="meta" role="status">This contact has unsubscribed, so emails cannot be sent to them.</p>
      ) : null}
      {timeline && timeline.unsubscribed === null ? (
        <p className="meta" role="status">Could not check whether this contact has unsubscribed, so sending is switched off for now. Reload to try again.</p>
      ) : null}
      <form onSubmit={sendMail} className="crm-timeline-add">
        <select aria-label="Start from a template" value="" onChange={(e) => pickTemplate(e.target.value)}>
          <option value="">Start from a template…</option>
          {(timeline?.emailTemplates || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          {timeline?.emailDesigns?.length ? (
            <optgroup label="Designed in the Builder">
              {timeline.emailDesigns.map((d) => <option key={d.id} value={`design:${d.id}`}>{d.name}</option>)}
            </optgroup>
          ) : null}
        </select>
        <input type="text" aria-label="Subject" placeholder="Subject" value={mailSubject} onChange={(e) => setMailSubject(e.target.value)} />
        {timeline && timeline.emailDesigns === null ? (
          <p className="meta" role="status">Could not read the emails designed in the Builder just now, so they are not listed.</p>
        ) : null}
        {mailDesign ? (
          <p className="meta" role="status">
            This sends the design “{mailDesign.name}” as it was made in the Builder.{' '}
            <button type="button" className="btn" onClick={() => setMailDesign(null)}>Write a Message Instead</button>
          </p>
        ) : (
          <textarea aria-label="Message" rows={6} value={mailBody} onChange={(e) => setMailBody(e.target.value)} placeholder="Write your message. {{firstName}} is filled in for you." />
        )}
        {timeline && timeline.bounce ? (
          <p className="meta crm-timeline-bounce" role="status">
            The last email to {timeline.bounce.email} bounced on {formatWhen(timeline.bounce.at)}. {timeline.bounce.reason}
          </p>
        ) : null}
        {timeline && timeline.bounceChecked === false ? (
          <p className="meta crm-timeline-bounce" role="status">Could not check whether the last email to this address bounced.</p>
        ) : null}
        <button type="submit" className="btn" disabled={mailSending || !timeline || timeline.unsubscribed !== false}>{mailSending ? 'Sending…' : 'Send Email'}</button>
      </form>
      {mailError ? <p role="alert" className="crm-timeline-error">{mailError}</p> : null}
      {mailNote ? <p role="status" className="meta">{mailNote}</p> : null}
      {unread.length > 0 && timeline && timeline.events.length > 0 ? (
        <p className="meta">{unread.map((s) => (s.notSetUp ? `${s.error}, so notes and calls are not shown.` : `Could not read ${s.label} just now, so some history may be missing.`)).join(' ')}</p>
      ) : null}
      {loading && !timeline ? <p className="meta">Loading history…</p> : null}
      {timeline && timeline.events.length === 0 ? <p className="meta">{timeline.emptyReason}</p> : null}
      {timeline && timeline.events.length > 0 ? (
        <ol className="crm-timeline-list" style={{ listStyle: 'none', padding: 0 }}>
          {timeline.events.map((ev) => {
            const href = safeHref(ev.link);
            return (
              <li key={ev.id} data-type={ev.type} style={{ borderLeft: '3px solid var(--border, #ccc)', padding: '0.25rem 0.75rem', marginBottom: '0.75rem' }}>
                <div className="meta">{TYPE_LABELS[ev.type] || ev.type} · {formatWhen(ev.at)}{ev.by ? ` · ${ev.by}` : ''}</div>
                <div><strong>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{ev.title}</a> : eventTitle(ev)}</strong></div>
                {ev.detail ? <div style={{ whiteSpace: 'pre-wrap' }}>{ev.detail}</div> : null}
                {ev.deletable && ev.noteId ? (
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => void removeNote(ev.noteId as string)}>Delete</button>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}
