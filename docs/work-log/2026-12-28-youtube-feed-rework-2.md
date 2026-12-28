## 2026-12-28 — Add a Feed of saved videos to Acquire YouTube (second review round)

Review found that the Feed's send could still put one project's videos into another project's Target, and could still lose videos from the list. All fixed in the Feed screen:

- **Switching project during a send.** The send waits 7 seconds between batches (20 seconds when YouTube's limit is hit). It checked the project before the wait, not after, so a video could be posted into the project Dane had just switched to. It now checks again after every wait, right before each send.
- **"Stop After This Batch".** Pressed during a wait, it used to let one more batch go. It now stops, and the rate-limit retry stops too.
- **Skipping while the next page loads.** A page already on its way carried the old position, so three videos went missing. When videos leave the list during a load, the screen drops that reply and reads again from the corrected place.
- **A skip or send finishing after a project switch** no longer lowers the new project's count.
- **While the screen is still finding out what the project holds** (or could not), an empty list says so plainly instead of claiming everything was sent.

Each fix has a test that fails without it.
