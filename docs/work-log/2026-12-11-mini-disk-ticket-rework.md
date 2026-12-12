## 2026-12-11 — Tell Dane on the tracker when the Mac Mini is short of disk space and cannot free it itself, review fixes (#1173)

Review found two problems. If the disk-floor setting was typed wrong, the disk keeper crashed before it could write its "cannot tell" note to the ticket; it now says CANNOT TELL and writes the ticket. And the health check graded the MacBook's disk against Reel Spinner's floor, though only the Mini runs Reel Spinner; it now skips the disk check on any machine that runs neither the studio worker nor the disk keeper, and says so.
