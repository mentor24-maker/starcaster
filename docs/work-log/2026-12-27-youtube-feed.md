## 2026-12-27 — Add a Feed of saved videos to Acquire YouTube

Acquire › YouTube now opens with a **Feed** section above Research, Target and Extract. It lists the videos Dane bookmarked in Chrome (and, if he chooses, the ones he only watched), newest saved first. He ticks the ones worth processing and clicks **Send Selected to Target**; they go into the same processing Research already uses. Nothing is sent on its own, because there are about 3,700 videos.

What it does for him:
- Each video is one row, however it was linked (a link with `&t=`, `youtu.be`, the phone address, or a Shorts link are all the same video).
- A video first seen as "watched" and later bookmarked becomes bookmarked, and keeps its tags, notes and status. A repeat from Phoebe never brings a sent or skipped video back as new.
- Sending works through the ticked videos a few at a time, shows progress, and stays under the 10-sends-a-minute limit. A video is marked **Sent** only when the server says it saved it; a video YouTube says is gone becomes **Unavailable**; any other failure stays **New** and the row says why. **Skip** hides a video and can be undone.
- After a send, the Target table refreshes without reloading the page.
- An empty Feed says why (nothing sent by Phoebe yet, or which filter matched nothing).

Behind it: one shared server definition of "which YouTube video is this link" (`lib/youtubeVideoId.js`) replaced three separate copies that did not understand Shorts links. The old admin screen's own copy got the same Shorts fix.
