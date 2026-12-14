## 2026-12-14 — Fix the Monday report check that raised a false alarm (#1195)

The new report tool writes a finished weekly report over the Google Doc, then re-reads the Doc to be sure the words landed. It compared the page's raw code for curly quotes and ampersands with the Doc's plain characters, so a perfectly good write looked like a failure and would have posted a false alarm. It now translates those codes first and skips any word it cannot translate. A test covers a page ending in a curly apostrophe. I also restored a space that had been dropped in package.json.
