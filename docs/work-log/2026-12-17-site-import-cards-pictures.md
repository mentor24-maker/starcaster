## 2026-12-17 — Imported cards open the wrong article and lose their pictures (SC-1115)

Site Import had two faults that showed on Press Play's home page. First, each
card in a row opened the previous card's article, because the section's own
"Explore all articles" link sat just before the cards and was read as the
first card's link. The row finder now notices when that happens and reads the
same row starting one element later, so every card keeps its own link.

Second, cards' links kept the old site's full address, so visitors left the
new site; they now get the same rewrite as every other imported link. And
pictures inside an imported text block stayed pointed at the old site, where
our page cleaner removes them, so visitors saw empty slots even though the
files were already copied. They now use our stored copy, and any picture with
no copy is listed in the import report (`textPictures`) instead of vanishing.

Review round 1 fixes: the card-row shift now happens only when the link at the front is worded unlike the other cards' links and the link after the row is worded like them (so a "See all" link after cards that start with their own link no longer steals a card's address); lazy-load `data-src`/`data-srcset` no longer fool the picture rewrite; picture lists with commas inside an address are left intact; `&amp;` addresses find their stored copy; and the dry run now prints every text-block picture that was not copied.
