## 2026-12-23 — Add document and web page keyword discovery to Word cloud

The Word cloud's settings panel has a new **Discovery** section. A builder chooses up to 10 PDF or Word documents (each up to 10 MB) and types up to 10 web addresses, picks how many keywords they want (20 to start, 100 at most), and clicks **Find Keywords**. The panel counts the words and short phrases that appear most (filler words, bare numbers and web addresses are left out) and lists them ranked, each with a tick box. **Add Ticked Words** puts the ticked ones in the cloud at weight 5, never adds a word the cloud already has, and refuses to go past 100 words.

Nothing is guessed by AI, and nothing is stored but the words that get added. Documents are read inside the browser and never uploaded. Web pages are read by the server through a new sign-in-only route that refuses private and local addresses, including ones reached by a redirect. A document or address that cannot be read is named with the reason, so it never looks like a page with no keywords.

The PDF and Word readers are large, so they are a separate file (`public/word-cloud-readers.js`, built by `npm run build:word-cloud-readers`) that the panel adds to the page only when a document is first read. The Builder's own bundle grew by about 14 KB, which is the new panel code, and does not contain the readers.

### Review round 1 (2026-12-23)

- **A crafted web page could freeze the server for about half a minute.** The page reader checked, for every footnote number, all the text collected so far. It now looks only at the last few characters it wrote. A page of 200,000 footnote numbers is read in well under a second, and the new test failed against the old code (it took 11 seconds) before it passed.
- **A mistyped web address was shown twice** ("foo bar "foo bar" is not a web address."). The reason no longer repeats the address, and a test checks the line as it is drawn.
- **"How many keywords" now uses the panel's standard number field** instead of a hand-set width, so the panel's layout check measures it.

**Review round 3.**
Review found the new Discovery section pushed the Word cloud panel's other settings (Label, Background, margins) far to the right, scattered its list of found keywords, and made "How Many Keywords" as wide as a text box.

The cause was one thing: the panel treats any block that holds a field strip as a set of label-and-control pairs and merges it into the panel's shared grid, so the Discovery block's long hint text widened every column. "How Many Keywords" is now a proper field of the panel's own grid (the panel holds its value), and the Discovery block holds only prose, boxes and buttons, which the panel already lays out correctly. The keyword rows now say outright that the tick box stays small and the word, count and box sit on one line from the left edge.

Checked in a real browser at 1920 wide: the other columns keep their normal width, "How Many Keywords" is digit-sized, and each keyword row is one line.
