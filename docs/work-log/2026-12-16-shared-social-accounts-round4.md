## 2026-12-16 — Shared social accounts: tests for Buffer channels and Publish due (#1237)

Added checks that run the real code for the Buffer channel rules (a channel outside the project is refused; the channel list shows a member only their own) and made the "Publish due" button leave alone posts a plain member may not send, so an owner's scheduled post is no longer marked failed by someone else's click. Each new check was shown to fail when its rule is switched off.
