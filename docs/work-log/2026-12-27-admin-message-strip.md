## 2026-12-27 — Show every StarCaster admin message in the one strip, in plain words

Before, each admin screen reported its results in its own way: some put a
message in the strip under the header, some kept a line inside the panel, and
a few copied the same helper. A second message could also wipe out an error
you had not read yet, and a page that failed to load only said so for a moment.

Now one script, the strip's own, shows every result, keeps errors until you
close them (or try the same thing again, or open another screen), and puts a
displaced error back when the newer message goes away. Saving a contact or a
project says "saved" with the small card, and a failed save says what happened,
names what to do, and leaves what you typed in the form. A page or timer that
fails to read now says so at the top of its own page and lists every failure
together. A check blocks any screen from keeping its own copy again.
Published pages are not touched.

Second round, after review found more: an old error that no one could take back
(because the screen gave it no name) no longer returns after the retry works;
the project save names every refusal so the next try clears them; an error
inside a window comes back in that window when a success fades; a "Saving…"
line is kept when another screen opens; saves in the Substack and YouTube
panels use the small card; failures that arrive inside a "success" reply (the
reason was not saved) stay as errors; row actions only clear their own row's
error; a contact that saved but would not redraw is no longer called "not
saved"; switching a mailbox on or off no longer jumps the page to the top; and
about thirty "Could not load …" messages now appear at the top of the page they
belong to instead of on the strip.

Third round: a "Could not load …" line now appears only on the screen that was
reading, never on whichever screen is open when the failure arrives, and it goes
away by itself when that same list is read again (done once, in the shared
request code, not in thirty places). Refresh Queue on YouTube Comments now says
so when the read fails and keeps the rows on screen instead of emptying them;
pressing Acquire again clears an old media failure; switching projects on the
YouTube Outreach and Substack panels drops the previous client's messages; the
asset list ignores a slow answer for a list that is no longer open; and things
a click starts (choosing a project image, the hashtag picker) report in the
strip, where the click happened. The style guide now says plainly that an error
with no action name is replaced by the next message.

Fourth round: a "Could not load …" line is written on the screen that was open
when the read started (so a list borrowed by another screen, such as Create
Content reading topics, still says so), and nowhere if the person has left. A
read that runs on a timer no longer takes back an error nobody has seen; only
Refresh Queue, opening the screen again or the × does. A "Saving…" line is
finished even when its result is said inside a window, and a success said just
before a window closes now shows in the strip. The app's own "refresh failed"
for a screen now sits on the page, not the strip, and is not said twice. A new
pipeline move takes back the old History warning.
