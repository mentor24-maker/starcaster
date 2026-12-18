## 2026-12-17 — Add search, a topic menu and Listen buttons to the News Headlines module (#1278, review fixes)

Review found the Listen buttons were invisible: white words on a see-through button, so a visitor saw blank space under each headline. They now have the page's text colour and an outline, so they show on light and dark sections.

Two speech bugs are fixed too. If you filtered away the headline being read, the voice kept going with no Stop button; now it stops when its headline leaves the list. And pressing Stop then Listen quickly on one headline could leave the button saying "Listen" while it read; the module now ignores late "finished" signals from an utterance that was already replaced.

Each Listen button is now named for its headline for screen readers, and clicking the search box, menu or Listen inside the Builder no longer opens the module's settings.

New render checks measure that the three controls are absent by default, appear when switched on, and that the Listen button is actually visible. Each was broken on purpose and failed before being restored.
