## 2026-12-23 — Remove the Reel Spinner switch from Context notes

Assets › Context used to show a "Reel Spinner reads this" switch on every note
and file. Reel Spinner now keeps its own notes in its own app, and nothing in
StarCaster read the switch any more, so it did nothing. The switch is gone from
the page, and so is the code behind it (the list of tools, the reader that
collected switched-on notes, and the extra SQL file that added the column).

Notes and files work exactly as before, and a note saved while its switch was
on still opens. The `used_by` column stays in the database for now (the next
slice, SC-1154, drops it); StarCaster simply no longer reads or writes it.
`npm run context -- dump` no longer prints a "used by" column or line.
