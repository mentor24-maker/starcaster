## 2026-12-09 — Let Dane choose auto or manual for each paid Reel Spinner step

Reel Spinner makes three paid AI calls: scoring a recording's best moments, re-cutting a rough cut from Dane's note, and writing YouTube text. Until now each started on its own. The Footage screen now has an Auto / Manual choice for each one. Everything starts on Auto, so nothing changes until he flips one.

On Manual the step waits for a button: **Score moments** on a recording, **Re-cut now** and **Write YouTube text** on a rough cut. The screen says "waiting for you" in words, then "asked — waiting for the Mac Mini" once he has pressed it, so a held recording never looks stuck. Pressing twice still queues one job. If the choice cannot be read (for example the new database file has not been run yet), the worker treats the step as Manual and the screen says why, because spending by mistake is worse than waiting.

One database file needs running: `docs/SQL/video_studio_step_modes.sql`.

**Send-back fix (#1152):** a pressed button used to flip back to "waiting for you" about a minute later, because the Mac Mini deleted the request the moment it queued the job. The request now stays on file, stamped as queued, until the job finishes, so the card keeps saying "asked — waiting for the Mac Mini". The database file gained one column (`queued_at`). The screen also now says when the Score moments button will appear, and what to do if scoring was switched back to Auto after a Manual hold.

**Second send-back fix:** the Pause AI line now names only the steps on Auto, so it no longer says everything is running while the line under it says steps are waiting for a button. The "YouTube text" label no longer breaks in the middle of the word. If the database file has not been run, the screen now says that, by file name, instead of showing the database's own error.

Also fixed before merging: a card set to Manual no longer promises the YouTube text "within a few minutes", and a recording you have already pressed Score moments on no longer tells you to press it.
