## 2026-12-14 — Send a client's scheduled posts from that client's own connected accounts, not StarCaster's (#1194)

StarCaster checks every five minutes for posts that are due and sends them. Until now that check always used StarCaster's own shared accounts, so a client's scheduled post would have gone out under the wrong name, or failed. It now uses the account the client connected on the Connections screen, the same one "Publish now" uses.

If a client's project has no account connected for that channel, the post is marked failed with a plain message ("<Project> has no X account connected…") and nothing is sent. StarCaster's own posts, and posts with no project, work exactly as before. If StarCaster cannot tell right now whether a connection exists, the post waits and is tried again on the next pass instead of failing.
