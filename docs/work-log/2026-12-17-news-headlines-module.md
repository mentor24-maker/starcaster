## 2026-12-17 — News Headlines module (#1269)

Site owners can now add a **News Headlines** module in the Builder. They list news feeds (for example the BBC's), give each a source name and an optional topic, and the module shows the newest stories from all of them, newest first, each with its source, how long ago it was posted, a short excerpt, and a link to the original story. A news section no longer goes stale the day it is built.

Our server reads the feeds, not the visitor's browser, and remembers what it read for 15 minutes so busy pages do not hammer the news sites. A visitor's request carries only which page and module it is, never a feed address; the list comes from what the owner saved, so nobody can make our server open an address of their choosing. In the Builder, a feed that cannot be read is named with the reason; on the live site it is simply left out, and if nothing can be shown the module shows nothing.

Search, topic menu and Listen come next (SC-1118), then Press Play's page (SC-1119).
