## 2026-12-04 — A failed backup that leaves its temporary copy behind now turns the test suite red (#PR)

On Dec 1 the Mini's backup kept failing and left a 590 MB temporary copy behind each time, which filled the disk and stopped the tracker. SC-949 fixed that, but nothing ever ran the backup and made it fail, so someone could undo the fix and every test would still pass.

There is now a test that runs the real backup script in a throwaway home and temp folder, against a local stand-in for GitHub. It forces the clone, the commit and the push to fail, one at a time, and fails if a temporary copy is left. A fourth case (`--local-only`, which keeps the copy on purpose) proves the test can see a leftover at all. To make that possible the script gained two switches that do nothing unless set: `BACKUP_REMOTE` and `BACKUP_NO_MACHINE_PROBES`. Break-tested: with the cleanup line disabled the three failure cases fail; restored, all four pass.
