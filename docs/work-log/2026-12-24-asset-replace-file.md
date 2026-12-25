## 2026-12-24 — From the Edit Asset page, allow overwriting asset

The Edit Asset page now has a Replace File field. Choose a new file and click Replace File, and the asset's file is swapped for it. The asset keeps its name, caption, category, topic, tags, comments and associations. Only the file, its size and, for pictures, the dimensions, thumbnail and smaller copies change.

Pictures go through the existing image-replace route, so their thumbnail and scaled copies are rebuilt. PDFs, Audio, Video and other files use a new replace route that changes only where the asset points and how big it is. Large Audio and Video go straight to storage, as they do on the Upload form. A file of the wrong kind is refused with a message naming the asset's type. Assets from another project cannot be touched. If the file uploads but the record cannot be updated, the page says the replace failed and the new file is removed.

Pages that already use the asset keep showing the old file until updated; that is the next ticket (SC-1167). The old file is not deleted from storage.
