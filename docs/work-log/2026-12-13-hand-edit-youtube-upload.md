## 2026-12-13 — Upload a hand-made edit's Export to YouTube as Private (#1184)

A finished Export of a hand-made edit can now be asked to go up to the Dane of Earth YouTube channel, always as **Private**, with a title, description and tags Dane types. This is the behind-the-scenes half: the database columns that remember the request, the website route that takes it, and the job on the Mac Mini that does the upload. The Editor button that asks for it is the next ticket (SC-1004).

The Mini downloads the Export back from Drive (its own copy is deleted once it is on Drive), checks the YouTube sign-in belongs to the right channel, and sends it in pieces so a dropped connection carries on from where YouTube got to. It deletes its downloaded copy only after YouTube confirms the video, never touches the Drive file, and never sends a second copy if it is retried. The description ends with the credit the music needs and nothing else; a track the music shelf does not know stops the send with a plain reason, rather than going up without its credit.

One new database file, `docs/SQL/video_hand_edit_youtube_setup.sql`, has to be run on production before the Mini job does anything. Until then Preview and Export work exactly as before.
