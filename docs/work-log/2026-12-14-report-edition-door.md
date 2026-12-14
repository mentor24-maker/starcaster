## 2026-12-14 — The weekly report's narrative lands on Dane every Monday because the build lane cannot open the Google Doc (#1195)

Every Monday the report run files a "write the narrative" ticket. The build lane used to
write it, but it can no longer use the Google Drive sign-in directly, so the last one
stopped and landed on Dane with a question he could not answer.

This adds one command the lane is allowed to run, `npm run report:edition`. `fetch` saves a
week's figures file, page and Doc text to a folder. `put` lays a finished page over that
week's page and Google Doc in place, so every link keeps working, then reads both back from
Drive before saying it worked. It will not create a file, and it refuses an empty page or
one still showing the "Not written yet" slot. If Drive can't be reached it posts one line
to the bus and stops.

The Monday ticket now spells out these steps, and says a Drive failure stays in Rework and
never goes to Dane, because there is nothing for him to decide.

### Rework round

The new tool re-reads the Google Doc after writing to be sure the words landed. It compared the page's raw code for curly quotes and ampersands with the Doc's plain characters, so a good write looked like a failure and would have posted a false alarm. It now translates those codes first and skips any word it cannot translate; a test covers a page ending in a curly apostrophe. A space dropped in package.json is restored.
