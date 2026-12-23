## 2026-12-23 — Pipeline board: show column names, clean up history for a removed duplicate card

The column headings on the sales pipeline board were invisible: they used a page-banner HTML element that the whole app styles as a tall black block, so "New lead", "Contacted" and the rest were black text on black. They are now plain boxes and show normally.

Also fixed: when a double-clicked form Submit made two cards and the extra one removed itself, its "Added to the pipeline" line stayed in the contact's History. The extra card's history line is now removed with it.
