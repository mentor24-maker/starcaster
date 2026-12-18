## 2026-12-17 — Questions and answers: Builder switches now show at once (#1285)

Review found that in the Builder, ticking "Start With the First Item Open" or
"Allow Only One Open at a Time" changed nothing on the canvas until a reload.
The list now starts over whenever either switch changes. Also fixed: editing a
question's text always lands on that question even after a reorder or delete;
two items that somehow shared an id no longer open together; the module is now
covered by the check that keeps builder-only notes off live sites; and the
module's palette icon no longer looks identical to Quiz's.
