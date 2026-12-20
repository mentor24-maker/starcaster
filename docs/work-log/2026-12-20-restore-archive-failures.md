## 2026-12-20 — Make restoring a page archive report failed pages as a failure, and restore a few pages at a time

Restoring a saved page archive used to answer "success" even when every page
failed to restore, and it fired one database write per page all at once, so a
300-page archive meant 300 writes in the same instant. Now the pages are written
five at a time. If no page restores, the editor shows an error naming the first
reason. If only some fail, the editor shows an error-styled message with the
count and the first reason instead of a green success line. An empty archive
says it was empty rather than "restored 0".
