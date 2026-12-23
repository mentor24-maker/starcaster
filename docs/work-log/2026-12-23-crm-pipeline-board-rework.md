## 2026-12-23 — Pipeline board: fixes after review

Review sent the sales pipeline board back with three problems, now fixed:

- **Dragging a card did nothing in Firefox.** Firefox only starts a drag when the card hands over some data; it now does.
- **One person could never have a second deal.** The "Add to board" list hid anyone who already had a card, and cards had no title. Anyone can now be added again, with an optional title (for example "Website redesign") shown on the card. Forms and bookings still never drop the same person twice.
- **An unreadable contact list looked like an empty CRM.** If the database refused to list contacts, every card read "a contact that no longer exists". The board now says the contacts could not be read.

Smaller fixes: a double-clicked Submit can no longer put the same person on the board twice; the fall-back to the first column happens only when the chosen column is really gone; and choosing where a form's leads land changes only that one setting, leaving the form's alert and confirmation settings alone.
