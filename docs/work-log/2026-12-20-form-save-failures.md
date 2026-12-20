## 2026-12-20 — Tell the editor when a form fails to save instead of answering success (#1297)

Third round on the Forms save fix. The old Builder screen no longer breaks when the forms list can't be read: it keeps what it had and shows "Could not load forms" with the reason, instead of failing every table on the page. An edit that matches no form (deleted meanwhile) now says "Form not found" rather than "Form saved", and an insert that returns nothing is reported as a failure. A database refusal such as a duplicate now keeps its real status (for example 409) instead of always showing as 500.
