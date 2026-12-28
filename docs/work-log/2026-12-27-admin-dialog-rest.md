## 2026-12-27 — Replace the rest of StarCaster's admin browser pop-ups with the admin dialog

Every remaining "are you sure?" box in the admin screens (Messaging, the posts
editor, Acquire, YouTube, Training, Assets, Video, Asset Categories, Polls,
Promote Social and Campaigns) now opens in the same shared dialog the CRM and
Settings screens got in the last ticket. Where a question named nothing ("Delete
this tweet?") it now names the item. Training's four `alert` boxes became
messages in the strip, and the YouTube editor's "insert link" box keeps the text
you had selected.

A new check, P1, fails the build if anyone adds a browser pop-up to an admin
file again. The Builder's own questions are left alone on purpose and listed as
not covered. Published pages are untouched: only admin scripts changed.

After review: a question asked from inside another open window (the Acquire
pattern inspector, the old poll editor) used to open hidden behind it. The shared
question now sits above every admin window and, when a native dialog is open,
mounts inside it so its buttons can be pressed. The "Cancel job" wording now says
cancelling also removes the job from the history, and the three questions that
named nothing now name the item. The Cancel-does-nothing tests now run the
publish and the bulk delete and check that No sends no request.
