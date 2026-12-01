## 2026-12-01 — Make the machine backup back off and say why when its push to GitHub fails (#1138)

On the night of 11/30 the Mini's backup could not send itself to GitHub. It
gave no reason, and because it never counted as done it tried again on every
ten-minute wake for eleven hours, each try costing another 600 MB of disk.

Now a failed push says why in plain words (too large, cannot sign in, cannot
reach GitHub, the repo moved). It remembers the failure and waits an hour,
then two, then four, then six at most before the scheduled run tries again,
and it says when the next try will be. After three failures in a row, or if
the disk is too full to start, the bus hears about it once; the next good
push clears it. A run started by hand always tries straight away.

The real reason it failed was one 560 MB log being copied whole when only its
last 256 KB was meant to go. The step that cuts it read the whole file first,
which breaks for files that big, and then quietly copied the whole thing.
It now reads only the end of a big file, and if it ever cannot, it says so
and leaves the file out instead of copying it whole.

After review: if the Mac's clock ever jumped and a failure was recorded with a
time in the future, the back-off would have held every backup until real time
caught up — days — while its "next try after" kept moving. A failure dated in
the future is now ignored, so the next run simply tries. The backup also stops
and says why if it cannot even fetch from GitHub first, instead of carrying on
and blaming the push; and it no longer calls a machine shutdown "GitHub was
too slow".
