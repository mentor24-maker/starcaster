## 2026-11-30 — Make the ticket-class backfill script and its table say type instead of kind (#1135)

Two days ago Spirality renamed a ticket's "Kind" to "Type". StarCaster's one-off script that filled in each ticket's type, who started it and how it ended (built for SC-813 and run once on 2026-11-16) was still asking for "kind". If anyone had run it again, it would have said all 816 tickets were wrong, and every fix it tried would have been refused. Nothing in the tracker was actually wrong.

The script and its table now say "type". Run against the tracker as a dry run, all 816 tickets read as already right and nothing was written. The script also now refuses, out loud, when it is pointed at a ticket door from before the rename, because the door StarCaster's lanes use by default today is one of those, and it would otherwise have given the same false "816 to change" answer.
