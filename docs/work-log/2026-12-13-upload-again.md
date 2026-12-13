## 2026-12-13 — Add an Upload Again button for videos YouTube refused on Rough Cuts (#1180)

When YouTube refused a finished video, its Rough cuts card showed the reason but nothing on the screen could send it again; an agent session had to do it. The card now has an **Upload again** button. It puts the video back where the Mac Mini's upload watcher looks, and the old reason is cleared. It works only for videos that failed at the upload. A video whose render broke has no finished file, so the server refuses it with a plain reason.

Review round 1: the reason shown on a refused video's card used to end "this screen has no button that sends it again yet", right above the new Upload again button. It now says to fix the cause and press Upload again. Two out-of-date code comments were reworded to match. Videos already refused keep the old sentence until they are retried.
