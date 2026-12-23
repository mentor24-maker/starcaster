## 2026-12-23 — CRM overhaul 3 of 7: a sales pipeline board

The CRM has a new Pipeline tab: a board with columns (New lead, Contacted, Proposal sent, Won, Lost to start with) and a card for each lead. Drag a card to another column, or use the "Move to" menu on the card, which also works from the keyboard. Each site can rename its columns, add its own and delete empty ones.

A card is its own record, so one person can have several. New contacts land on the board by themselves: a person who sends a lead-capture form goes into the column chosen for that form (set under "Where new leads land" on the Pipeline tab; a form with no choice uses the first column), and a person who books a meeting goes into the first column. Someone already on the board is not added a second time. Every arrival and move is written on the contact's History, with the names of the columns as they were at the time.

If you delete a column, forms pointing at it fall back to the first column and the screen says so. A column that still holds cards cannot be deleted, and it says how many. Deleting a contact removes its cards. Saving a form in the older form editor keeps its pipeline choice.

Needs `docs/SQL/crm_deals.sql` run once; until then the Pipeline tab says the pipeline is not set up on this site, and everything else keeps working.
