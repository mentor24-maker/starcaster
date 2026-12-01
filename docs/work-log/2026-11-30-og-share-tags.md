## 2026-11-30 — Add Open Graph and social share tags to the first HTML (#1136)

When you paste a link into a chat app or a social post, the app reads the
first HTML the site sends and looks for "share tags" to draw a preview card:
a title, a short description, a picture. Client sites sent none, so those
cards came out blank.

Every client page now sends them. The card's title, description and address
are the very same ones the page already gives Google (SC-937, SC-938), taken
from the same result, so the card and the page can never disagree. A blog
post is marked as an article and uses its featured image; every other page
uses the project's logo.

A picture is only named when a social app can actually fetch it. A logo saved
inside the project as an embedded `data:` image, or saved as an `/api/assets/`
address (which needs a StarCaster sign-in and is blocked on client domains),
gets a card with no picture instead of a broken one.

**The count the ticket asked for was not taken.** How many live sites store
their logo as an embedded image is still unknown: this pass could not reach
production's data (the production-key route was refused, and the local
database containers were stopped). Unknown, not zero — a later pass with a
read-only route can count it before deciding on a follow-up.
