## 2026-11-29 — List a day's events on tap in the phone-width event calendar (#1123)

On a phone, the public event calendar's month view used to shrink each event
to a small coloured dot. A visitor could tell that something was on a given day
but not what it was, and the dots were too small to tap.

Now a day with dots can be tapped on a phone. Its events appear in a short list
right under the calendar: when each one starts (or "All day", or "Cancelled"),
its name, and its venue colour, each line linking to the event's own page.
Tapping the same day closes the list; moving to another month clears it.
Picking a venue in the colour key narrows the list the same way it narrows the
dots. On a computer screen nothing changes, because each day there already
shows its events by name.

Five automatic browser checks now guard it, and each one was broken on purpose
and seen to fail before being trusted.
