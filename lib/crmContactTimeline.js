'use strict';

/**
 * One timeline per CRM contact (SC-1140, CRM overhaul 2 of 7): forms they sent,
 * meetings they booked, emails and notes typed by hand, newest first. Each source already points at the one contact
 * record by id, so this reads them together; it stores nothing itself.
 *
 * `buildTimeline` is pure (tested without a database). `loadTimeline` reads the
 * sources. A source that cannot be read is NAMED in `sources` and never left
 * out silently: a missing source and an empty one are different things
 * (CLAUDE.md landmine 17, and DOCTRINE: a sweep reports what it could not check).
 */

const submissionsStore = require('./crmFormSubmissionsStore');
const bookingStore = require('./bookingStore');
const notesStore = require('./crmContactNotesStore');
const changesStore = require('./crmChangesStore');
const dealsStore = require('./crmDealsStore');
const tasksStore = require('./crmTasksStore');
const contactEmail = require('./crmContactEmail');
const emailEvents = require('./crmEmailEvents');
const { getForm, getLastFormStoreError } = require('./crmFormsStore');

const NOTE_LABELS = {
  note: 'Note',
  call: 'Call',
  email_sent: 'Email sent',
  email_received: 'Email received',
};

function ts(value) {
  const ms = Date.parse(String(value || ''));
  return Number.isFinite(ms) ? ms : 0;
}

function iso(value) {
  const ms = ts(value);
  return ms ? new Date(ms).toISOString() : '';
}

function summarizeData(data) {
  if (!data || typeof data !== 'object') return '';
  return Object.entries(data)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
    .slice(0, 6)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`.slice(0, 200))
    .join('\n');
}

function eventsFromSubmissions(rows, formNames = {}) {
  return rows.map((s) => ({
    id: `form:${s.id}`,
    type: 'form',
    at: iso(s.createdAt),
    title: `Sent the form "${formNames[s.crmFormId] || 'a form whose name could not be read'}"`,
    detail: summarizeData(s.data),
    link: s.pageUrl || '',
  }));
}

function eventsFromBookings(rows) {
  const out = [];
  for (const b of rows) {
    // startsAt is the CURRENT time. After a move, the original "Booked" and
    // "Cancelled" lines would print the new time, which was never theirs, so
    // they carry no time at all. The client formats `startsAt` for the reader.
    const moved = Boolean(b.rescheduledAt);
    const withTime = b.startsAt && !moved ? { startsAt: b.startsAt, startsAtJoin: ' for ' } : {};
    out.push({
      id: `booking:${b.id}`,
      type: 'booking',
      at: iso(b.createdAt),
      title: 'Booked a meeting',
      detail: b.visitorNote || '',
      ...withTime,
    });
    if (b.cancelledAt) {
      out.push({ id: `booking-cancelled:${b.id}`, type: 'booking', at: iso(b.cancelledAt), title: 'Cancelled the meeting', detail: '', ...withTime });
    }
    if (moved) {
      out.push({
        id: `booking-moved:${b.id}`, type: 'booking', at: iso(b.rescheduledAt),
        title: 'Moved the meeting', detail: '',
        ...(b.startsAt ? { startsAt: b.startsAt, startsAtJoin: ' to ' } : {}),
      });
    }
    if (b.notifiedAt && b.notifyStatus) {
      const failed = b.notifyStatus === 'failed';
      out.push({
        id: `booking-email:${b.id}`,
        type: 'email',
        at: iso(b.notifiedAt),
        title: failed ? 'Latest booking email could not be sent' : 'Latest booking email sent',
        detail: failed ? b.notifyError || '' : '',
      });
    }
  }
  return out;
}

function eventsFromNotes(rows) {
  return rows.map((n) => ({
    id: `note:${n.id}`,
    noteId: n.id,
    type: n.kind === 'call' ? 'call' : n.kind === 'note' ? 'note' : 'email',
    at: iso(n.occurredAt),
    title: NOTE_LABELS[n.kind] || 'Note',
    detail: n.body,
    by: n.createdBy || '',
    deletable: true,
  }));
}

function eventsFromMoves(rows) {
  return rows.map((m) => ({
    id: `pipeline:${m.id}`,
    type: 'pipeline',
    at: iso(m.createdAt),
    title: m.fromStageName ? `Moved from "${m.fromStageName}" to "${m.toStageName}" on the sales board` : `Added to the sales board in "${m.toStageName}"`,
    detail: m.note || '',
    by: m.createdBy || '',
  }));
}

function eventsFromChanges(rows) {
  return rows.map((c) => ({
    id: `change:${c.id}`,
    type: 'change',
    at: iso(c.createdAt),
    // An 'updated' row is one field changing; any other action (SC-1165: a card
    // removed, a follow-up added, reopened or deleted) stores its whole sentence in `field`.
    title: c.action === 'updated' ? `Changed ${c.field} from "${c.oldValue}" to "${c.newValue}"` : c.field,
    detail: '',
    by: c.createdBy || '',
  }));
}

/** Only COMPLETED follow-ups are history; an open one belongs on the Follow-ups screen. */
function eventsFromTasks(rows) {
  return rows.filter((t) => t.status === 'done' && (t.completedAt || t.dueDate)).map((t) => ({
    id: `task:${t.id}`,
    type: 'task',
    at: iso(t.completedAt || `${t.dueDate}T00:00:00Z`),
    title: `Follow-up done: ${t.title}`,
    detail: t.assignedTo ? `For ${t.assignedTo}. Was due ${t.dueDate}.` : `Was due ${t.dueDate}.`,
    by: t.completedBy || '',
  }));
}

function eventsFromUnsubscribe(row) {
  if (!row || !row.createdAt) return [];
  return [{
    id: `unsubscribed:${row.email}`,
    type: 'email',
    at: iso(row.createdAt),
    title: 'Unsubscribed from emails',
    detail: row.source === 'staff' ? 'Marked by your team.' : 'Used the unsubscribe link in an email. The CRM will not email this address again.',
  }];
}

function eventsFromEmailResults(rows) {
  const out = [];
  for (const m of rows) {
    if (m.deliveredAt) out.push({ id: `email-delivered:${m.id}`, type: 'email', at: iso(m.deliveredAt), title: 'Email delivered', detail: m.subject ? `Subject: ${m.subject}` : '' });
    if (m.bouncedAt) {
      out.push({
        id: `email-bounced:${m.id}`, type: 'email', at: iso(m.bouncedAt), title: 'Email bounced',
        detail: [m.subject ? `Subject: ${m.subject}` : '', m.bounceReason].filter(Boolean).join('\n'),
      });
    }
    if (m.firstOpenedAt) {
      const times = m.openCount > 1 ? `Opened ${m.openCount} times.` : '';
      out.push({
        id: `email-opened:${m.id}`, type: 'email', at: iso(m.firstOpenedAt), title: 'Email opened',
        detail: [m.subject ? `Subject: ${m.subject}` : '', times, 'This time is the first open. An open is a hint, not proof they read it: some mail programs open every email automatically, and others block the tracking picture.'].filter(Boolean).join('\n'),
      });
    }
  }
  return out;
}

/**
 * `sources`: [{ key, label, ok, error?, skipped? }] — one per place looked.
 * `contact`: the CRM contact (for the empty explanation).
 */
function buildTimeline({ contact, sources, events }) {
  const sorted = events
    .filter((e) => e.at)
    .sort((a, b) => ts(b.at) - ts(a.at) || String(b.id).localeCompare(String(a.id)));
  const unread = sources.filter((s) => !s.ok && !s.skipped);
  let emptyReason = '';
  if (!sorted.length) {
    const added = contact?.createdAt ? ` on ${String(contact.createdAt).slice(0, 10)}` : '';
    const from = contact?.source ? ` (source: ${contact.source})` : '';
    const notSetUp = unread.find((s) => s.notSetUp);
    if (notSetUp && unread.length === 1) {
      emptyReason = `Nothing to show yet. ${notSetUp.error}, so notes and calls cannot be kept here until it is set up.`;
    } else if (unread.length) {
      emptyReason = `Nothing to show, but ${unread.map((s) => s.label).join(' and ')} could not be read just now, so this may not be the whole story.`;
    } else {
      emptyReason = `No activity yet: this contact was added${added}${from}, and has not sent a form, booked a meeting or been written up since. Add a note to start the history.`;
    }
  }
  return { events: sorted, sources, emptyReason };
}

async function loadTimeline(contact, scope) {
  const sources = [];
  const events = [];

  const subs = await submissionsStore.listSubmissionsForContact(contact.id, scope);
  sources.push({ key: 'forms', label: 'Form submissions', ok: subs.ok, error: subs.ok ? '' : subs.error });
  if (subs.ok) {
    const formNames = {};
    for (const id of [...new Set(subs.data.map((s) => s.crmFormId).filter(Boolean))]) {
      // getForm never throws: null means "no such form" OR "could not ask" (see
      // its comment). Only a clean read that finds nothing says "no longer exists".
      const f = await getForm(id, scope);
      if (f) formNames[id] = f.name || 'an unnamed form';
      else if (getLastFormStoreError()) formNames[id] = null;
      else formNames[id] = 'a form that no longer exists';
    }
    events.push(...eventsFromSubmissions(subs.data, formNames));
  }

  const bookings = await bookingStore.listBookingsForContact(500, contact.id, scope);
  sources.push({ key: 'bookings', label: 'Bookings', ok: bookings.ok, error: bookings.ok ? '' : bookings.error });
  if (bookings.ok) events.push(...eventsFromBookings(bookings.data));

  const notes = await notesStore.listNotesForContact(contact.id, scope);
  sources.push({ key: 'notes', label: 'Notes', ok: notes.ok, error: notes.ok ? '' : notes.error, ...(notes.notSetUp ? { notSetUp: true } : {}) });
  if (notes.ok) events.push(...eventsFromNotes(notes.data));

  const moves = await dealsStore.listMovesForContact(contact.id, scope);
  // A site that has not set the board up has no moves to show: that is not an unreadable source.
  sources.push({ key: 'pipeline', label: 'Sales board', ok: moves.ok, error: moves.ok ? '' : moves.error, ...(moves.notSetUp ? { skipped: true } : {}) });
  if (moves.ok) events.push(...eventsFromMoves(moves.data));

  const changes = await changesStore.listChangesForContact(contact.id, scope);
  // A site that has not set change history up has none to show: that is not an unreadable source.
  sources.push({ key: 'changes', label: 'Changes', ok: changes.ok, error: changes.ok ? '' : changes.error, ...(changes.notSetUp ? { skipped: true } : {}) });
  if (changes.ok) events.push(...eventsFromChanges(changes.data));

  const tasks = await tasksStore.listTasksForContact(contact.id, scope);
  // A site that has not set follow-ups up has none to show: that is not an unreadable source.
  sources.push({ key: 'tasks', label: 'Follow-ups', ok: tasks.ok, error: tasks.ok ? '' : tasks.error, ...(tasks.notSetUp ? { skipped: true } : {}) });
  if (tasks.ok) events.push(...eventsFromTasks(tasks.data));

  const unsub = await contactEmail.getUnsubscribe(contact.email, scope);
  // A site that has not set unsubscribes up has none to show: that is not an unreadable source.
  sources.push({ key: 'unsubscribes', label: 'Unsubscribes', ok: unsub.ok, error: unsub.ok ? '' : unsub.error, ...(unsub.notSetUp ? { skipped: true } : {}) });
  if (unsub.ok) events.push(...eventsFromUnsubscribe(unsub.data));

  const results = await emailEvents.listForContact(contact.id, scope);
  // A site that has not set delivery tracking up has no results to show: that is not an unreadable source.
  sources.push({ key: 'delivery', label: 'Email delivery results', ok: results.ok, error: results.ok ? '' : results.error, ...(results.notSetUp ? { skipped: true } : {}) });
  if (results.ok) events.push(...eventsFromEmailResults(results.data));

  const bounce = await emailEvents.getBounce(contact.email, scope);
  const designs = await contactEmail.listDesigns(scope);

  const result = buildTimeline({ contact, sources, events });
  // Whether the contact can be emailed: null = could not be read (the screen says so, never "fine").
  return { ...result, unsubscribed: unsub.ok ? Boolean(unsub.data) : null,
    // The last email to this address bounced: { email, at, reason } or null. `bounceChecked: false` means it could not be read (never "fine").
    // With no table there is nothing recorded, so that is a clean "no bounce", not an unreadable one.
    bounce: bounce.ok ? bounce.data : null, bounceChecked: bounce.ok || Boolean(bounce.notSetUp),
    emailTemplates: contactEmail.TEMPLATES,
    // The project's designed emails from the Builder (SC-1169); null = could not be read (the screen says so).
    emailDesigns: designs.ok ? designs.data.map((d) => ({ id: String(d.id), name: d.name, subject: d.subject })) : null };
}

module.exports = { buildTimeline, loadTimeline, eventsFromSubmissions, eventsFromBookings, eventsFromNotes, eventsFromMoves, eventsFromChanges, eventsFromTasks, eventsFromUnsubscribe, eventsFromEmailResults };
