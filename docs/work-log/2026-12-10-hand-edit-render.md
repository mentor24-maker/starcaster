## 2026-12-10 — Render a hand-made edit on the Mac Mini as a preview and a finished MP4 (#1161)

The video editor can now turn an edit into a video. **Preview** makes a small,
quick one and **Export** a full-quality MP4, both put in Drive with a link on
the edit. The Mac Mini does the work from the original recordings, because the
website cannot do it. It checks there is room before downloading anything, and
a render that fails says why on the screen. No AI is used.

Render status is kept in its own small table (one SQL file to run), so pressing
a button is not counted as saving the edit. Title cards and text on screen are
not drawn yet; an edit that has them is refused rather than rendered without.
