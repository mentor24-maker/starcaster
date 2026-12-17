## 2026-12-16 — Refuse a stale blog post save

Saving a blog post from a copy that is older than what is stored now is refused, with the same plain message pages give, and the editor offers Reload or Overwrite. Before, the second of two people editing the same post silently replaced the first one's work, and posts have no history to restore from. The editor keeps the new date after each of its own saves, so saving twice in a row still works. Scripts and tools that change posts without opening them now say so on purpose, and a save that does not say which version it started from is refused.

The Reload and Overwrite buttons shown when a blog post save is refused now carry their own colours, so a client's site theme can no longer make them invisible.
