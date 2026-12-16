## 2026-12-16 — Use the shared social accounts only for a platform owner or admin (#1237)

Pressing "Send now" on a social post used to fall back to StarCaster's own shared accounts whenever the project had none connected, whoever was pressing. Now only a StarCaster owner or admin can use the shared accounts. Anyone else gets a plain sentence saying the project has no account connected for that channel and where to connect one, and nothing is sent. Telegram and Facebook Personal, which have no per-project connection, are owner/admin only. A Buffer channel is accepted only if it belongs to the project's own Buffer account, and the channel list shows a non-owner only those channels.

Review follow-up: the same rule now applies when a post is created or cloned, not only when Send now is pressed. Before, a team member could schedule a Telegram post a minute ahead and the timed sender would send it from StarCaster's own bot. Now anyone who is not a StarCaster owner or admin is told plainly that nothing was saved.

Round 3: the checks for this fix now run the real code. They save and clone a post as an ordinary member and as an owner, and press Send now as an ordinary member, and each check fails if its guard is switched off. The refusal sentence also now says "Telegram" and "Facebook Personal" instead of capital letters.
