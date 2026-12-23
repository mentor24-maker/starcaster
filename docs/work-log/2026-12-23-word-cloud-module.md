## 2026-12-23 — Replicate WaveCenter word cloud module

The Builder has a new **Word cloud** module. A builder lists up to 100 words, gives each a weight from 1 to 10, and the heavier words are drawn larger. They can choose the font (from a fixed list of 20), thickness, up to six colours, whether some words stand upright, how tight the spacing is, and whether the heaviest words sit in the middle.

The cloud is the same everywhere: nothing is random, and sizes are a share of the cloud's own width, so a phone shows the same arrangement, smaller. Words are written as text, never HTML, and only listed fonts and `#rrggbb` colours reach a page. A cloud with no words tells the builder so in the editor and shows nothing on a live site. The existing Blog tag cloud is untouched.
