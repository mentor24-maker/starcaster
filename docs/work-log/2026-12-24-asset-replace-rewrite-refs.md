## 2026-12-24 — Update pages to the new file when an asset is replaced

Replacing an asset's file used to change only the asset's own record. Pages hold a copy of the file's web address, so every page and saved section kept showing the old picture.

Now, after a replace (the Edit Asset upload, other file types, and the Image Editor's save), the server finds every Builder page draft and saved section in the same project that held the old address, or one of the old scaled copies or thumbnail, and switches it to the new one. Pages that do not use the file are not touched. Each changed page is read back to make sure no section was lost and the old address is gone. Anything it could not update is named in the on-screen message instead of being hidden. Nothing is published: a live page changes when it is next published. The old file is left in storage.
