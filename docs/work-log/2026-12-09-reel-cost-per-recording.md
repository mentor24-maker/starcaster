## 2026-12-09 — Show what each recording cost in AI on the Footage screen

Reel Spinner's AI calls were already counted, but no count said which video it
was for. Each paid call (scoring moments, re-cut, YouTube text) now writes the
recording's id on its usage row. Assets › Footage has an AI Cost column
("AI cost: $0.04 (3 calls)") that opens the list of calls, and Observe lists
the last 30 days by recording. A model with no known price reads "not priced"
and a file from before this reads "not tracked before <date>", never $0.

Checked first: the Mini's calls were already reaching the production usage log.

After review: the cost is now plain text with a small **Show Calls** button under it (the old button spilled out of the table); "not tracked before" dates from when tracking began; a priced call under a tenth of a cent reads "<$0.001"; and a long list of calls can no longer count one twice.
