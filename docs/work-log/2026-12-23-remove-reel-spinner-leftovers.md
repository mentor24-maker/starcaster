## 2026-12-23 — Remove Reel Spinner from Starcaster

Reel Spinner now runs as its own app, and most of its files left StarCaster on Dec 19. This is the first of three clean-up steps. It checked every file the move list promised against Reel Spinner's own folder: all 211 are there (208 by name, 3 replaced by a job that does the same thing), and the four changes Dane decided not to bring across are written down as decisions. The result is in `docs/REEL_SPINNER_REMOVAL.md`.

Then it deleted what was left: two old documents, two ticket-writing jobs that moved with Reel Spinner, an empty list of speech-to-text model files and the doctor check that read it, and an old address entry that no longer points at anything. One shared helper that booking still uses was renamed so its name no longer says "Reel Spinner". The menu link to Reel Spinner stays, and so do the Context switch and the database tables, which the next two steps handle.

Nothing a visitor or an admin sees has changed.

After review: the script that stands up a new machine (`scripts/provision_node.sh`) still tried to read the deleted model list and crashed partway. That section is gone, and a new test runs the whole dry run so this kind of gap is caught next time.
