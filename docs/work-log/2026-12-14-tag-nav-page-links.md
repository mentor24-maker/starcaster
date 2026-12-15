## 2026-12-14 — Warn before deleting a page that the Tag List and Tractor Nav modules link to (#1212)

Two Builder modules let you type a page address by hand: Tag List's "Page URL" and Tractor Nav's "Dot Link". If that page was later renamed or deleted, the link quietly broke, and neither the delete warning on Builder › Pages nor the weekly broken-links check noticed.

Both boxes now use the page list, so the link follows a rename, and both are on the list those two checks read. A typed `https://…` address still works in the Dot Link, and anything saved earlier renders as before. The Tag List is marked as one that adds to its address, so a "section on that page" is not offered there.
