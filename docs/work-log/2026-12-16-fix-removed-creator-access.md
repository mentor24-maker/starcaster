## 2026-12-16 — Removing the person who created a project does not remove them (SC-1085)

When someone was removed from a project, StarCaster marked them removed, but a
"recovery" step that re-adds projects a person created gave the project straight
back to them. That step now applies only when the person has no membership
record at all, so a removed person stays removed. A test covers a removed
creator, an active creator, and the no-record case.
