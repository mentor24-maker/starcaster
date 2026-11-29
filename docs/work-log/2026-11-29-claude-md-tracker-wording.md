## 2026-11-29 — Update CLAUDE.md watchdog sections that still say ClickUp (#1121)

CLAUDE.md is the first thing every agent session reads, and it was still
telling them that the watchdogs keep their reports on ClickUp tickets. They
moved to the tracker in November. An agent that believed the old text could
go looking in the wrong place, or report a watchdog as missing when it was
fine.

The passages now name each tracker ticket by its exact title and today's id:
Team chat (SC-820), Pipeline pulse (SC-821), Node roll call (SC-822), SQL
waiting for you (SC-823), Broken links on client sites (SC-824) and Pipeline
pause switch (SC-921). ClickUp is still mentioned where it is history, or where
a command still carries the old name (`npm --prefix "/Users/daneofearth/loop-logs/releases/release-2" run clickup`, the `clickup-task`
branch stamp), and those places now say the name is an old one.

Checking each passage against the code turned up one thing that is actually
broken: `check:shots` can no longer attach its before-and-after pictures to a
ticket, because the tracker's door has no attach command. CLAUDE.md now says
so plainly instead of promising the pictures arrive. The code was not changed
here.

The comments in `lib/nodeHeartbeat.js` got the same correction; no code
changed.
