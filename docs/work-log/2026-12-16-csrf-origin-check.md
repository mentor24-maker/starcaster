## 2026-12-16 — Refuse requests that come from another website

Changes made through a signed-in browser now have to come from StarCaster's own site (or an approved one). A request that another website tricks the browser into sending is refused, and the sign-in cookies are no longer sent along with such requests. Public forms, booking, webhooks and the client sign-in page still accept outside posts on purpose. JSON routes also refuse a body that was not sent as JSON.
