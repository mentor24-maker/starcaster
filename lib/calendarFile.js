'use strict';

/**
 * THE CALENDAR FILE — the one copy (SC-930).
 *
 *   buildIcs(...)              an .ics file holding one VEVENT
 *   googleCalendarUrl(...)     Google Calendar's "new event, filled in" link
 *   outlookCalendarUrl(...)    Outlook's equivalent
 *   calendarEntryForEvent(...) one date of a public event, as the three above take it
 *
 * Two callers, and that is why it is its own file: the booking emails attach
 * the .ics (lib/bookingEmails.js, which re-exports buildIcs unchanged) and the
 * public event page offers "Add to calendar" (EventDetailPreview in
 * components/builder-template-preview.tsx). The event page is bundled for the
 * BROWSER, so nothing here may use Node — bytes are counted with TextEncoder,
 * never Buffer, and there is no require().
 *
 * TIMES. A timed entry is written in UTC (the trailing Z), which every
 * calendar app turns into the reader's own clock. An ALL-DAY entry is written
 * as plain dates (VALUE=DATE, end exclusive), because "all day" is a date on
 * the wall and not an instant: written as midnight-to-midnight UTC it would
 * land on the wrong day, or straddle two, for anybody west of Greenwich.
 */

const HOUR_MS = 3600000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** One line: no line breaks, so a name cannot add a property. */
function oneLine(value, max = 200) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
}

/** 2026-12-01T17:00:00.000Z → 20261201T170000Z */
function icsTime(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** 2026-12-01 → 20261201 */
function icsDate(date) {
  return String(date).replace(/-/g, '');
}

/** RFC 5545 §3.3.11: backslash, semicolon, comma and newline are escaped. */
function icsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

const encoder = new TextEncoder();
const byteLength = (text) => encoder.encode(text).length;

/**
 * RFC 5545 §3.1: a content line is at most 75 octets; longer ones continue on
 * the next line after a CRLF and one space. Counted in BYTES, and never
 * splitting a multi-byte character, so an accented name stays readable.
 */
function foldLine(line) {
  if (byteLength(line) <= 75) return line;
  const parts = [];
  let current = '';
  let size = 0;
  let limit = 75;
  for (const char of line) {
    const len = byteLength(char);
    if (size + len > limit) {
      parts.push(current);
      current = '';
      size = 0;
      limit = 74; // the leading space of a continuation line counts
    }
    current += char;
    size += len;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** YYYY-MM-DD plus n days, done on the calendar rather than on instants. */
function addDays(date, days) {
  const [y, m, d] = String(date).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The all-day dates, checked: the end is exclusive and always after the start. */
function allDayRange(startDate, endDate) {
  if (!DATE_RE.test(String(startDate || ''))) throw new Error('an all-day entry needs a start date (YYYY-MM-DD)');
  const end = DATE_RE.test(String(endDate || '')) && endDate > startDate ? endDate : addDays(startDate, 1);
  return { start: startDate, end };
}

/** The timed instants, checked. */
function timedRange(startsAt, endsAt, what) {
  const start = Date.parse(startsAt);
  const end = Date.parse(endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error(`${what} needs a start and an end`);
  return { start, end };
}

/**
 * The "add to calendar" file. `sequence` must go up each time the entry
 * moves, or a calendar app keeps the old time; the same `uid` makes a second
 * download update the entry instead of adding another.
 *
 * All day: pass `allDay: true` with `startDate` and (exclusive) `endDate` as
 * YYYY-MM-DD; a missing or non-later end means one day.
 */
function buildIcs({
  uid, startsAt, endsAt, summary, description = '', url = '', location = '',
  sequence = 0, now = Date.now(), allDay = false, startDate = '', endDate = '',
  product = 'Booking Calendar',
}) {
  let when;
  if (allDay) {
    const range = allDayRange(startDate, endDate);
    when = [`DTSTART;VALUE=DATE:${icsDate(range.start)}`, `DTEND;VALUE=DATE:${icsDate(range.end)}`];
  } else {
    const range = timedRange(startsAt, endsAt, 'buildIcs');
    when = [`DTSTART:${icsTime(range.start)}`, `DTEND:${icsTime(range.end)}`];
  }
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//StarCaster//${oneLine(product, 60)}//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${icsText(uid)}`,
    `DTSTAMP:${icsTime(now)}`,
    ...when,
    `SEQUENCE:${Math.max(0, Math.floor(sequence))}`,
    'STATUS:CONFIRMED',
    `SUMMARY:${icsText(oneLine(summary, 300))}`,
    ...(description ? [`DESCRIPTION:${icsText(description)}`] : []),
    ...(url ? [`URL:${icsText(url)}`] : []),
    // The Google Meet link (SC-913), or an event's place: calendar apps show LOCATION as its own line.
    ...(location ? [`LOCATION:${icsText(location)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/** Google's `dates=` value: two UTC instants, or two plain dates for all day. */
function googleDates(entry) {
  if (entry.allDay) {
    const range = allDayRange(entry.startDate, entry.endDate);
    return `${icsDate(range.start)}/${icsDate(range.end)}`;
  }
  const range = timedRange(entry.startsAt, entry.endsAt, 'googleCalendarUrl');
  return `${icsTime(range.start)}/${icsTime(range.end)}`;
}

/** Google Calendar's new-event screen with the entry filled in. */
function googleCalendarUrl(entry) {
  const params = new URLSearchParams({ action: 'TEMPLATE', text: oneLine(entry.summary, 300), dates: googleDates(entry) });
  if (entry.description) params.set('details', String(entry.description));
  if (entry.location) params.set('location', oneLine(entry.location, 500));
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** Outlook's new-event screen with the entry filled in. Times in UTC. */
function outlookCalendarUrl(entry) {
  const params = new URLSearchParams({ path: '/calendar/action/compose', rru: 'addevent', subject: oneLine(entry.summary, 300) });
  if (entry.allDay) {
    const range = allDayRange(entry.startDate, entry.endDate);
    params.set('startdt', range.start);
    params.set('enddt', range.end);
    params.set('allday', 'true');
  } else {
    const range = timedRange(entry.startsAt, entry.endsAt, 'outlookCalendarUrl');
    params.set('startdt', new Date(range.start).toISOString().replace(/\.\d{3}Z$/, 'Z'));
    params.set('enddt', new Date(range.end).toISOString().replace(/\.\d{3}Z$/, 'Z'));
  }
  if (entry.description) params.set('body', String(entry.description));
  if (entry.location) params.set('location', oneLine(entry.location, 500));
  return `https://outlook.live.com/calendar/0/deeplink/compose?${params.toString()}`;
}

/** The calendar date `ms` falls on in `timeZone` (the UTC date if the zone is not a real one). */
function zonedDate(ms, timeZone) {
  const read = (zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ms));
  try {
    return read(timeZone || 'UTC');
  } catch {
    return read('UTC');
  }
}

function safeFileName(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'event';
}

/**
 * One date of a public event, as buildIcs / googleCalendarUrl /
 * outlookCalendarUrl take it — or null when there is no usable start.
 *
 *   event       the event as /api/events/<slug> returns it
 *   occurrence  the date the page is about (a repeating event's `focus`,
 *               which already carries that date's own changed times); null
 *               for a one-off, whose own startsAt / endsAt are used
 *   timeZone    the zone the event's dates are read in (eventTimeZone)
 *   description plain text (the page strips the rich text's tags)
 *   pageUrl     the page's own address, written as the entry's URL
 *
 * No end time means one hour after the start. The UID is the event plus the
 * date, so downloading twice updates one calendar entry, and two dates of a
 * repeating event are two entries.
 *
 * @param {{ event: any, occurrence?: any, timeZone?: string, description?: string, pageUrl?: string }} input
 */
function calendarEntryForEvent({ event, occurrence = null, timeZone = 'UTC', description = '', pageUrl = '' }) {
  if (!event) return null;
  const startsAt = occurrence ? occurrence.startsAt : event.startsAt;
  const endsAt = occurrence ? occurrence.endsAt : event.endsAt;
  const start = Date.parse(String(startsAt || ''));
  if (!Number.isFinite(start)) return null;
  const endRaw = Date.parse(String(endsAt || ''));
  const end = Number.isFinite(endRaw) && endRaw > start ? endRaw : start + HOUR_MS;
  const allDay = Boolean(occurrence ? occurrence.allDay : event.allDay);
  const date = occurrence && DATE_RE.test(String(occurrence.date || '')) ? occurrence.date : zonedDate(start, timeZone);

  let startDate = '';
  let endDate = '';
  if (allDay) {
    startDate = date;
    // The last day the event runs, in its own zone, then the day after it (exclusive).
    const lastDay = Number.isFinite(endRaw) && endRaw > start ? zonedDate(endRaw, timeZone) : date;
    endDate = addDays(lastDay > date ? lastDay : date, 1);
  }

  const location = [event.locationName, event.locationAddress]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .filter((part, i, all) => all.indexOf(part) === i)
    .join(', ');
  const slug = safeFileName(event.slug || event.title);
  return {
    uid: `event-${event.id || slug}-${date}@starcaster`,
    summary: String(event.title || 'Event').trim() || 'Event',
    description: String(description || '').trim(),
    location,
    url: String(pageUrl || ''),
    allDay,
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(end).toISOString(),
    startDate,
    endDate,
    fileName: occurrence && occurrence.recurring ? `${slug}-${date}.ics` : `${slug}.ics`,
  };
}

module.exports = {
  buildIcs,
  googleCalendarUrl,
  outlookCalendarUrl,
  calendarEntryForEvent,
  foldLine,
  icsText,
  icsTime,
};
