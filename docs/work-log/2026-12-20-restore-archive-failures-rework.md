## 2026-12-20 — Make restoring a page archive report failed pages as a failure, and restore a few pages at a time (#1299, rework)

Review found the Archives screen people actually use (the older Restore All button) still showed a partial failure and an empty archive as a green success. It now shows the server's message, which names the reason or says the archive was empty, and draws it as an error when any page failed. The newer editor screen also treats an empty or unreadable answer as an error instead of "Restored 0 page(s)".
