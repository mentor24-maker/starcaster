## 2026-12-09 — Add a daily spending cap to Reel Spinner's AI calls

Reel Spinner now stops spending on AI once it reaches a daily limit, $1.00 or
20 calls to start with, whichever comes first. You set both numbers on the
Footage screen, which also shows what has been spent today. When the limit is
hit, the paid steps (scoring moments, re-cuts, YouTube text) simply wait for
the next day (midnight Mountain time) and the bus hears about it once. If the
app cannot read what was spent, it waits instead of guessing. This matters
because it spends API credit by itself whenever a recording lands.
