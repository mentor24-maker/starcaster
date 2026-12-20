## 2026-12-20 — In Builder > Page > Canonical Section add an Open in Modules link (#1300)

Third pass on the "Open in Modules" dialog. After the dialog saves a shared section, the page editor now takes in only the changes that belong to that section's copies. If the page was also saved from another tab in the meantime, the editor keeps its safety check and tells you to reload instead of silently overwriting that other save. A copy you inserted but had not saved yet now shows the new content right away.
