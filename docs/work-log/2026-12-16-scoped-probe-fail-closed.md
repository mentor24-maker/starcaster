## 2026-12-16 — Refuse a request when the database cannot confirm its client filter (SC-1058)

When the database was slow or briefly unreachable, the check that decides
whether to filter a request by client could get no answer, and some requests
then ran without the filter. Now a request in that moment is refused with a
"please try again" error instead. Only a definite answer that a table has no
client columns lets a request run unfiltered. Inserts and edits are covered the
same way. Tests were added that fail without the change, and a few existing
tests were adjusted to match the new refusal.
