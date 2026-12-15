## 2026-12-14 — Stop the public contact form saying Thank you when the contact was not saved (#1207)

When a visitor sent a message through a contact form on a client's site, the
form could say "Thank you" even though the database had refused to save it. The
message went into a local file that disappears on the live servers, so the lead
was lost and nobody knew. Now a contact only counts as saved when the database
sends the new row back. If it does not, the visitor sees "Your message could not
be sent. Please try again in a moment.", no alert or confirmation email goes
out, and the reason is written to the log. Repeat visitors (same email) and
normal submissions work exactly as before.
