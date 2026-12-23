## 2026-12-23 — Replicate WaveCenter word cloud module (review fixes)

Review found two problems in the Word cloud, and both are fixed.

- **A long word ran off the side of the page.** A 40-character word at the heaviest weight was almost 1,700 pixels wide inside a cloud that is 640 wide, so the whole page scrolled sideways, on phones too. A long word now breaks inside the cloud the way WaveCenter's does, and the lines are spaced a little more (1.15) like WaveCenter's.
- **A space could not be typed into a word.** The word field tidied what you typed on every keystroke, so "Ice " lost its space before the "c" arrived and you got "Icecream". The field now keeps exactly what was typed; the drawing still tidies the words.

Two new checks guard this: a test that types "Ice cream" one key at a time, and a browser check that a long word never widens the page. Each was seen to fail with its fix taken out.
