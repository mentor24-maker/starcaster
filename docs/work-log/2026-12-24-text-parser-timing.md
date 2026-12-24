## 2026-12-24 — Run the timing guard on the other server text parsers

The server has several places that take web page text from outside (an imported
blog, a news feed, a fetched page, an uploaded note) and strip the HTML out of it
with patterns. The Word cloud review found one of those patterns could take 28
seconds on an odd page and freeze the server. This change runs the same timing
test over the rest.

Nine of the twelve functions it covered turned out to be slow on a page built to
be slow (a page with 200,000 tags that never close took them over 80 seconds).
They are fixed with a small shared helper, `lib/linearHtmlStrip.js`, that gives
the same answer as the old patterns without re-reading the page from every tag.
A separate test checks the helper against the old patterns on 20,000 random
inputs per pattern. `extractTags` got a smaller fix for the common case.

Two functions are still slow and are marked as known failures in the test, with
their measured times, so a ticket can be filed: `extractTags` on a page full of
unclosed `rel="tag"` links, and `analyzeRunPages` on a page with a very long run
of spaces. Nothing any of these functions returns has changed.

Review then found the first round had tested some functions with pages that never
contained the tags they read, so they passed in 0.00 seconds without doing any
work. Each function now also gets pages made of its own tags (`<p`, `<time`,
`<img`, `<item`, `<link`, `<![CDATA[`), and that showed five more slow spots: the
blog body cleaner, the first-paragraph reader, the news feed reader, the
`<![CDATA[` unwrapper and the `<script` remover. They are fixed in the same helper
file, each one checked against its old pattern on 30,000 random pages.

A second review found the blog body cleaner was still slow on three kinds of page
(up to two minutes): a page full of `<p class="entry-meta" ` openers with one lone
`</p>` at the end, and a page full of `<img src="pixel.wp.com" ` tags with no `>`
anywhere. Both are fixed: the cleaner now checks whether a closing `>` or `</p>`
is left before trying each opener, so it stops at once instead of re-reading the
rest of the page from every one. The review also found one odd input
(`<p class="entry-meta" class="entry-meta > </p> ">tail`) where the new code
returned something different from the old pattern. That is fixed too, the new
code now backs up to a shorter opener the way the old pattern did, and the input
is in the comparison test. Each fix was reverted on purpose and its test failed.

A third review found three more pages that still froze the blog body cleaner for
17 to 38 seconds: a page full of `<p ` openers followed by one class value that
holds a `>` and `</p>`, the same with `<span `, and a class value made of the word
`byline` repeated with nothing to end the tag. Two small fixes: when the pattern
fails at one opener, other openers of the same name before the next `>` are
skipped (they could only match what it just failed to), and the class value is
checked for a keyword once before it is read, not once per keyword. Compared
against the old patterns on 300,000 random pages with 0 differences, and each
fix was reverted on purpose and its row failed (17.4 s and 26.8 s).
