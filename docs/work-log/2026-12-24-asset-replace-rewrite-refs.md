## 2026-12-24 — Update pages to the new file when an asset is replaced

Replacing an asset's file used to change only the asset's own record. Pages hold a copy of the file's web address, so every page and saved section kept showing the old picture.

Now, after a replace (the Edit Asset upload, other file types, and the Image Editor's save), the server finds every Builder page draft and saved section in the same project that held the old address, or one of the old scaled copies or thumbnail, and switches it to the new one. Pages that do not use the file are not touched. Each changed page is read back to make sure no section was lost and the old address is gone. Anything it could not update is named in the on-screen message instead of being hidden. Nothing is published: a live page changes when it is next published. The old file is left in storage.

**Rework (review notes).** Saved sections were being refused by the store every time, because their save did not say which version it started from; they now do, so a section someone saved in between is named instead of overwritten. A page is now re-read right before it is written and saved against that copy's date, so an edit made during a long replace is not overwritten. With no project named, nothing is listed or written (the stores would otherwise return every project's rows). Rich-text `srcset` lists are now switched too.

A page that failed to re-read used to crash the replace summary with a hidden error; it is now named on screen with its real reason.

Review round 3: a carousel (and FAQ, breadcrumb, blog table of contents) keeps its list of items as one block of text, so the pictures inside it were skipped and the message wrongly said no page used the file. The rewrite now reads that text as a list, swaps the addresses inside, and writes it back as text only when something changed. A new test uses that real shape and fails if the fix is taken out.
