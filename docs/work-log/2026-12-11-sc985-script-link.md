## 2026-12-11 — Tie each recording to the teleprompter script it was read from (SC-985)

Each recording session in Assets › Footage now has a "Script:" line with a
picker of the project's saved teleprompter scripts and a Clear button. The
recording remembers the script by its id, not its title, so renaming a script
shows the new name on every recording at once, and deleting a script leaves
the recording and its files exactly as they were (it just reads "none").

This only stores the link. It is what lets a later step compare what was said
with what was meant to be said, and give the YouTube title step the words to
work from, but neither of those is built here.

One small database change has to be run by Dane in Supabase
(`docs/SQL/video_session_script_link.sql`, after the saved-scripts one). Until
it is run the Footage screen says so in words and works as before.
