## 2026-12-23 — Add document and web page keyword discovery to Word cloud

The Word cloud's settings panel has a new **Discovery** section. A builder chooses up to 10 PDF or Word documents (each up to 10 MB) and types up to 10 web addresses, picks how many keywords they want (20 to start, 100 at most), and clicks **Find Keywords**. The panel counts the words and short phrases that appear most (filler words, bare numbers and web addresses are left out) and lists them ranked, each with a tick box. **Add Ticked Words** puts the ticked ones in the cloud at weight 5, never adds a word the cloud already has, and refuses to go past 100 words.

Nothing is guessed by AI, and nothing is stored but the words that get added. Documents are read inside the browser and never uploaded. Web pages are read by the server through a new sign-in-only route that refuses private and local addresses, including ones reached by a redirect. A document or address that cannot be read is named with the reason, so it never looks like a page with no keywords.

The PDF and Word readers are large, so they are a separate file (`public/word-cloud-readers.js`, built by `npm run build:word-cloud-readers`) that the panel adds to the page only when a document is first read. The Builder's own bundle grew by about 14 KB, which is the new panel code, and does not contain the readers.
