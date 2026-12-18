## 2026-12-17 — Add a questions-and-answers module (#1285), second fix

Review found that if a saved question reused another question's id, the
replacement id changed every time the page redrew, so that question could never
stay open. The replacement id now depends only on the saved list, so it is the
same on every redraw. A test reads the same list twice and expects identical
ids; undoing the fix on purpose made it fail.
