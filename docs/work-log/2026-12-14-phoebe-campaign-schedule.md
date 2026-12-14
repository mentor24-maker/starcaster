## 2026-12-14 — Let Phoebe set when a campaign's posts fire in StarCaster (#1196)

Phoebe's door into StarCaster can now give each draft post in a campaign its time, written as a clock time in the project's own timezone (for example "2026-12-21 09:00" in a Mountain-time project, which is stored as 16:00 UTC). StarCaster's own sender, which runs every five minutes, then fires the post at that time from the project's own connected accounts. She can also take a time away, which puts the post back to a draft so nothing fires.

It is switched off until Dane names `project.campaign.schedule` in `PHOEBE_DOOR_ALLOWED`. Every call checks all the posts first (in this campaign, still a draft or scheduled, a real time that is not in the past) and changes nothing if any one is wrong, naming the post. Each change is read back, and each call leaves a record with Phoebe as the actor. This is the last of four steps that let Phoebe write posts, add them, build a campaign and schedule it.
