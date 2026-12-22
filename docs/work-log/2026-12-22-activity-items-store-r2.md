## 2026-12-22 — Add the store and routes to list, filter and tag activity items: second review fixes (#1308)

Two more fixes from review. Asking for a page past the end of the list (which
happens when items are deleted, or a filter narrows the list, between two
scrolls) used to come back as an error; it now comes back as an empty page with
the real total and a plain note. And the list address now honours the `tz`
(time zone) a caller sends, so "from/to" dates can be read in a zone other than
Mountain time, as promised in the first round.
