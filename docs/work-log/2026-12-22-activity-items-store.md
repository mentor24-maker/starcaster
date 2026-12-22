## 2026-12-22 — Add the store and routes to list, filter and tag activity items (#1308)

The CRM's activity list (videos watched, sites visited, bookmarks, flagged profiles) now has its server side. Slice 1 made the tables; this slice lets the app read and change them: scroll a page at a time, filter by kind, date, tag or a word in the title or address, add items in batches without ever creating the same address twice, edit a title or note, delete, and tag many items at once from a proper tag list.

Why it matters: the screen (slice 4) and Phoebe's capture (slice 3) both sit on this. A repeat capture of the same address only refreshes its title and date seen, so tags and notes Dane has added are never overwritten. If the database says no, the answer is an error, not a quiet success. The new addresses are closed to a client's own site admin because this is the agency's outreach, not a client feature.

The shared fake database used by the tests learned four more things so these queries could be tested honestly: case-insensitive unique indexes, word search, several filters at once, and deleting an item along with its tag links.

Review round 1 fixes: a repeat of the same address inside one batch no longer wipes the channel name, channel link or source the first copy had; a channel link that is not a normal web address (for example `javascript:`) is dropped instead of saved; a bare "from"/"to" date now means a whole Mountain-time day, so an item seen at 11:30 PM Mountain on the 31st shows under the 31st; the "too many items for this tag" message no longer promises that narrowing will help; and adding tags checks every name before creating any, so one bad name leaves no stray tag behind.
