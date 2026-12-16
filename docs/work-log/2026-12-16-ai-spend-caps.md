## 2026-12-16 — Add limits and a daily cap to the AI and video features

The AI "suggest" buttons in Messaging, the persona builder and the Reddit and Bluesky reply drafts now have their own per-minute limits. Most AI features also stop for a project once it has made 500 AI requests in a day (the count restarts at midnight UTC); the person gets a plain sentence saying so (as a "too many requests" answer), and the team chat hears about it once a day per running server copy (two warm copies can each post it). The 500 can be changed with the `AI_DAILY_CALLS_PER_PROJECT` setting (`0` or `off` turns it off).

Not covered by the daily cap yet, because they carry no project through to the AI door: the Theme Wizard's AI calls. Other AI features that call without a project are also not capped.

Video generation is now for StarCaster owners and admins only, including the follow-on pieces of a longer clip. A clip can be between 1 and 24 seconds, and project members can no longer edit a video's progress fields. Video jobs count toward the spending alarm's daily figure, whether the figure comes from the bill or from Starcaster's own meter.
