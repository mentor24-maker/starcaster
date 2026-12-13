## 2026-12-13 — Upload a hand-made edit's Export to YouTube as Private: review fixes (#1184)

Review found the YouTube upload could go up with the wrong music credit, and four smaller gaps. Fixed:

- If Dane changes the edit's music after pressing Send but before the Mac Mini picks the job up, the job now stops and tells him to make a new Export, instead of crediting the wrong track.
- The watcher now says "OFF: the YouTube columns are not in the database yet" until the SQL is run, instead of a healthy-looking "0 queued".
- A job running late can no longer write "failed" or "on YouTube" onto a row a newer Export has already reset.
- A refused upload now forgets its saved session, so pressing Send again uses the new title and description.
- Making a new Export is now one guarded write, so a Send that lands at that moment is refused rather than silently wiped.

Worth knowing: a new Export of an edit already on YouTube clears the link to the first video, so pressing Send again puts up a second private copy.
