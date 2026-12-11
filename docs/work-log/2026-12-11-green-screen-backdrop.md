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

**Review fix:** the first version keyed on hue only, which left a green tint at
the default strength on a normal screen green and could take skin tones out at
higher settings. It now keys on colour distance, with the default raised to 0.7.
The test uses a realistic green (not pure green) and a skin-coloured subject at
the default strength.

**Second review fix:** the colour-distance key still took out black hair, grey
and dark clothes and dark skin when the Strength slider was turned past about
0.8, because dark colours are as far from pure green as pale greens are. The
key now scores each pixel by how much greener it is than its red and blue.
Screen greens (light or in shadow) score high; skin, hair, grey and denim score
zero or below, so they stay solid even at full strength. Green spill on the
edges is also removed. The test now checks eight kinds of subject at the default
and at full strength, and fails if the old key is put back.

**Third review fix:** the key compared green with the average of red and blue,
so a yellow, gold or teal shirt (lots of red or blue, little of the other) was
treated as green and went see-through, and the edge clean-up turned yellow
orange. It now compares green with the LARGER of red and blue, and the
clean-up only lowers green to that level, so yellow stays yellow. The test
clip is now ordinary 4:2:0 video (like real footage) and includes a yellow and
a teal shirt at the default and at full strength; it fails if the average is
put back. A duplicated filter line was also removed.
