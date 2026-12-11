## 2026-12-11 — Teleprompter scripts are only kept in one browser: save them to the project and tie each to its recording (slice 1: saved scripts) (#1167)

Until now the teleprompter kept one script, in the browser you happened to use. A script loaded on the MacBook was not on the iPad, and loading a new one threw the old one away.

Assets › Teleprompter now has a **Saved Scripts** list that belongs to the project, so it shows up on any device you sign in on. You can save what is in the box, save it as a new script, open one, rename it and delete it (delete always asks first). The box says which saved script is open and whether you have changed it since it was saved. Speed, text size and mirror stay in the browser, because they describe the device and the rig in front of it. The first time the new screen opens in a browser that still holds an old script, it asks once whether to save it to the project.

It needs one database file run in production, `docs/SQL/teleprompter_scripts_setup.sql`. Until then the screen says so in plain words and the teleprompter still reads whatever is in the box. If the database ever refuses a save, the screen says the save failed and keeps your text; it never claims it saved.

Tying a script to the recording made from it is the next slice (SC-985).
