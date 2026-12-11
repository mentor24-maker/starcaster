## 2026-12-11 — Add music and b-roll to the video editor

Dane can now pick one music track for a hand-made edit and lay cut-away footage
(b-roll) over part of a clip. The track comes from the same shelf Reel Spinner
uses and is mixed the same way (music 20 dB under the voice, faded in and out,
looped if short). B-roll shows another recording's picture for a chosen stretch
while the clip's own sound keeps playing; text on the clip stays on top.

Both are saved in the edit's list (the music as one extra entry, so no database
change), and a stretch that runs past its clip or past the b-roll's own
recording is refused with a sentence saying which.

**Review send-back fixes.** The b-roll recording picker now lists every recording with a known length, so typing in the search box can no longer make it show a different recording than the edit actually holds (an unknown one is shown as "Unknown recording"). The saved-edit card and the "Saved" line count clips and title cards only and say "with music" separately. The render worker now reads the music shelf once, up front, and uses that same shelf for both the check and the mix; an unreadable shelf is a plain sentence instead of a crash. The music download keeps the job's lease alive, and the "not enough room" message now lists the music size so its parts add up.
