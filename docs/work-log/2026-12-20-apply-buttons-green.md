## 2026-12-20 — Make every other Apply button in the admin app green (#1305)

The link pop-up's Apply button was fixed first (#1304). This does the rest:
every "Apply …" button in the admin app is now green and at the right-hand end
of its row, so it is where you expect it and looks like the button that saves
your change. One small style (`btn-row-end`) does the moving, and the UI
handbook now records the rule.
