## 2026-12-07 — A speed limit on public website forms (#1149)

Anyone, including a bot, could send a client's contact form as fast as they
liked, filling the contact list and setting off emails. Forms now accept 5
submissions a minute from one internet address. Past that, the sender still
sees "Thank you!", but nothing is saved or emailed.

Each form also has a limit of 60 an hour, counting everybody together. Past it,
messages are still saved in Contacts but no emails are sent, so a bot filling
the limit cannot make a real customer's message disappear.

The counting is kept in the database. The older email caps were counted in each
server copy's own memory, so they were much weaker than they looked; they now
use the same shared count.

If the counter itself is broken, messages go through: losing a real customer's
message is worse than letting some spam in. The limit starts working once
`docs/SQL/public_submit_counts.sql` has been run on the live database.

This is the first of two parts. The second (SC-964) adds a "page visit stamp".
