## 2026-12-16 — Two small leaks on forms and the Activity screen (#1253)

A form's private settings (who its alerts go to) are now shown only to the team that owns the form and to platform owners and admins; anyone else sees what a visitor sees.

The Activity screen now shows real entries, each project seeing only its own (platform owners and admins see everything). If reading fails it says so instead of showing an empty list. The browser can no longer write entries into the log; only the server does. The log table gets two new columns, which must be added on production (`docs/SQL/activity_log_project_scope.sql`) with or before the deploy.

**Review send-back fix.** The Activity screen's script and the Observe menu code both named the page `activityPage`, but the page on screen is `activityLogPage`. So opening the screen never loaded the log. Both now use the real name, and a test checks the names match. Entries written with no signed-in project (such as a visitor's public form submit) carry no project, so only platform owners and admins see them.
