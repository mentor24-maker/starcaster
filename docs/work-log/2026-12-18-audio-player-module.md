## 2026-12-18 — Add an audio player module that plays a file chosen from Media right on the page (SC-1125)

The Builder has a new "Audio player" module. You pick a recording from Media, optionally add a title and a transcript, and visitors play it right on the page with the browser's own player. It never starts by itself. The transcript sits folded under a "Show transcript" button (the same fold the Questions and answers module uses). With no file chosen, the Builder says to pick one and a live page shows nothing at all.

The ticket assumed Media could already hold sound files. It could not: the gallery silently hid anything that was not a picture or a video, and uploads only knew those two. So Media now also lists sound files (mp3, m4a, wav, aac, flac) and can upload them the way it uploads video. Pictures and videos behave exactly as before.

Checks: the real-browser render contracts for the player, the folding transcript and the empty states pass, and fail when the player's controls are removed on purpose. The side-panel layout check could not open its fixture page in this run, so the new settings panel was not measured by it.

**After review (#1286):** sound files now show only in the audio picker, so picture and background pickers no longer offer an mp3 that would turn into a broken image. The audio picker refuses non-sound files and formats the server would reject, with a plain message naming the formats that work. Pressing play on a recording in the picker no longer picks it.
