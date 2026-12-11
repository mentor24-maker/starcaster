## 2026-12-11 — Put a green screen backdrop behind Dane in the video editor

A clip in the video editor can now be switched to **Green screen**. The editor
takes the green out of the picture and puts a backdrop behind the person, in
both the preview and the finished export. With the switch off, a clip renders
exactly as before.

Backdrops come from a short list (`lib/studioBackdropShelf.json`) whose files
sit in Drive's `Studio › Backdrops` folder. The list is empty today because no
backdrop file exists yet; until Dane adds one, the screen says so instead of
leaving a greyed-out box unexplained. A backdrop that is missing from Drive or
is not a picture or video stops the render and names it.

A test builds a small green clip with a red square in it and runs the real
ffmpeg: the green becomes the blue backdrop, the red stays, and with the switch
off the green stays.
