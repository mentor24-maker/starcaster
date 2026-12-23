## 2026-12-23 — Follow-up tasks: fix evening due dates and three smaller slips

Review found that automatic follow-ups counted from the UTC date, so a meeting at 6pm Mountain or a form sent after 5pm Mountain was due a day late. They now count from the day in the site's own time zone (the booking calendar's, or Denver when the site has none), and a new test pins an evening time that fails on the old way.

Three smaller fixes came with it: switching CRM lists no longer leaves the old list's forms on screen (and a failed forms read now says so), a booking follow-up setting the menu did not list (like 10 days) is shown instead of "No follow-up", and ticking a task that someone already finished no longer re-stamps who finished it and when.
