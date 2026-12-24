'use strict';

// Timing guard (SC-1164) applied to every server-side file that strips HTML or
// text taken from outside (an imported blog, a news feed, a fetched web page,
// an uploaded context file), so a page built to be slow cannot freeze the
// server through any of them. The helper is SC-1160's; each function is its
// own test, so a failure names the one function.
//
// Set TIMING_REPORT=1 to print the time of every function on every input.
const test = require('node:test');
const { assertFastOnHostileInput, HOSTILE_HTML } = require('./timingGuard');

const { stripTags, cleanBody, extractTags, firstParagraphText } = require('../../lib/blogImportExtract');
const { toPlainText, parseFeed } = require('../../lib/newsFeeds');
const directAcquire = require('../../lib/directAcquire');
const { htmlToPlainText } = require('../../lib/builderPageContentExtract');
const blogAutoTag = require('../../lib/blogAutoTag');
const { htmlToText } = require('../../lib/contextReadout');
const { analyzeRunPages } = require('../../lib/patternAnalysis');

const report = (name, times) => {
  if (process.env.TIMING_REPORT) for (const t of times) console.log(`TIMING ${name}\t${t.input}\t${(t.ms / 1000).toFixed(2)} s`);
};

// Inputs built from the tags each function actually looks for. The standard
// inputs hold `<div `, `<script>`, `<a href` and the like, so a function that
// only reacts to `<p`, `<time`, `<img`, `<item` or `<link` does no work on them
// and "passes" in 0.00 s whatever it does (found in review, SC-1164 round 2).
// Each list is the tags one function reads, unclosed and repeated.
const repeat = (piece) => (n) => piece.repeat(n);
const own = (name, size, piece) => ({ name, size, build: repeat(piece) });
const BODY_INPUTS = [
  own('unclosed <p openers', 100000, '<p '),
  own('<p> never closed', 100000, '<p>'),
  own('<p class="entry-meta"> never closed', 100000, '<p class="entry-meta">'),
  own('<span class="byline"> never closed', 100000, '<span class="byline">'),
  own('<p>Filed Under: never closed', 100000, '<p>Filed Under:'),
  own('<time> never closed', 100000, '<time>'),
  own('<img src=" openers never closed', 100000, '<img src="'),
  { name: '<img src=" openers then one >', size: 100000, build: (n) => `${'<img src="'.repeat(n)}>` },
  { name: '<p class="entry-meta" openers then one >', size: 100000, build: (n) => `${'<p class="entry-meta" '.repeat(n)}>` },
  { name: '</p> inside each opener', size: 50000, build: (n) => `${'<p class="entry-meta" </p>'.repeat(n)}>` },
  { name: 'unclosed img with pixel.wp.com repeated', size: 50000, build: (n) => `<img src="${'pixel.wp.com'.repeat(n)}` },
  // Review round 3: openers that DO match but have nothing to close them.
  { name: '<p class="entry-meta" openers then one </p>', size: 100000, build: (n) => `${'<p class="entry-meta" '.repeat(n)}</p>` },
  { name: '<p class="entry-meta" x=" openers then one </p>', size: 100000, build: (n) => `${'<p class="entry-meta" x="'.repeat(n)}</p>` },
  { name: '<img src="pixel.wp.com" openers, no > anywhere', size: 100000, build: (n) => '<img src="pixel.wp.com" '.repeat(n) },
  { name: '<img src="pixel.wp.com"/ openers, no > anywhere', size: 100000, build: (n) => '<img src="pixel.wp.com"/'.repeat(n) },
  // Review round 4: openers that share ONE class attribute whose value runs past the only closer,
  // and one class value holding many keywords with nothing after it to end the tag.
  { name: '<p openers then one class value holding > and </p>', size: 100000, build: (n) => '<p '.repeat(n) + 'class="entry-meta > </p> ">' },
  { name: '<p class=" then byline repeated then </p>"', size: 100000, build: (n) => '<p class="' + 'byline'.repeat(n) + '</p>"' },
  { name: '<span openers then one class value holding > and </span>', size: 100000, build: (n) => '<span '.repeat(n) + "class='byline > </span> '>" },
];
const FEED_INPUTS = [
  own('<item> never closed', 300000, '<item>'),
  own('<entry> never closed', 300000, '<entry>'),
  own('<title openers never closed', 100000, '<title '),
  own('<link openers never closed', 100000, '<link '),
  { name: 'one item holding <link openers', size: 100000, build: (n) => `<item><title>t</title>${'<link '.repeat(n)}</item>` },
  { name: 'one item holding <title openers', size: 100000, build: (n) => `<item>${'<title '.repeat(n)}</item>` },
  { name: 'one item with a title and many <description openers', size: 100000, build: (n) => `<item><title>t</title><link>http://a.example/</link>${'<description '.repeat(n)}</item>` },
  own('<![CDATA[ never closed', 200000, '<![CDATA['),
  { name: '<![CDATA[ openers then one closer', size: 100000, build: (n) => `${'<![CDATA['.repeat(n)}]]>` },
];
const SCRIPT_INPUTS = [
  { name: '<script openers then one >', size: 100000, build: (n) => `${'<script '.repeat(n)}>` },
  { name: '<style openers then one >', size: 100000, build: (n) => `${'<style '.repeat(n)}>` },
  { name: 'alternating <script and <style openers then one >', size: 50000, build: (n) => `${'<script <style '.repeat(n)}>` },
];
const withOwn = (extra) => [...HOSTILE_HTML, ...extra];

const TARGETS = [
  ['blogImportExtract.stripTags', stripTags],
  ['blogImportExtract.cleanBody', cleanBody, undefined, withOwn(BODY_INPUTS)],
  ['blogImportExtract.extractTags', extractTags],
  ['blogImportExtract.firstParagraphText', (t) => firstParagraphText(t, ''), undefined, withOwn(BODY_INPUTS)],
  ['newsFeeds.toPlainText', toPlainText, undefined, withOwn([...FEED_INPUTS, ...SCRIPT_INPUTS])],
  ['newsFeeds.parseFeed', parseFeed, undefined, withOwn(FEED_INPUTS)],
  ['directAcquire.stripHtml', directAcquire.stripHtml, undefined, withOwn(SCRIPT_INPUTS)],
  ['directAcquire.stripStructuralHtml', directAcquire.stripStructuralHtml],
  ['builderPageContentExtract.htmlToPlainText', htmlToPlainText, undefined, withOwn(SCRIPT_INPUTS)],
  ['blogAutoTag.stripHtml', blogAutoTag.stripHtml, undefined, withOwn(SCRIPT_INPUTS)],
  // cheerio parses the whole page into a tree: about 0.2 s per 30,000 repeats and
  // still linear (0.18 s, 0.30 s, 0.56 s at 30,000, 60,000, 120,000), but 5.2 s on the
  // CI machine at 230,000. A quadratic here would take minutes, so the limit is raised.
  ['contextReadout.htmlToText', (t) => htmlToText(t), 20000],
];

for (const [name, fn, limitMs, inputs] of TARGETS) {
  test(`${name} stays fast on large hostile input`, () => {
    report(name, assertFastOnHostileInput(fn, { name: `${name}()`, ...(limitMs ? { limitMs } : {}), ...(inputs ? { inputs } : {}) }));
  });
}

// ── Known failures ───────────────────────────────────────────────────────────
// Each is slow today, was too large to fix in this change, and is named on the
// pull request so a ticket can be filed. They run on a SMALLER input than the
// standard ones (the standard ones take minutes to fail) and are marked `todo`,
// so a failure is reported as expected and the suite stays green. When one is
// fixed the test starts passing: delete the `todo` and widen it to the standard
// inputs.

test('blogImportExtract.extractTags on a page of unclosed rel="tag" anchors', {
  todo: 'Known slow: cubic. 800 anchors took 1.9 s, 1,200 took 6.6 s, and a real page can hold far more. The tag-link pattern in lib/blogImportExtract.js rescans to the end of the page from every anchor.',
}, () => {
  const inputs = [{ name: 'unclosed anchors with rel="tag"', size: 800, build: (n) => `${'<a rel="tag" href="x '.repeat(n)}</a>` }];
  report('blogImportExtract.extractTags', assertFastOnHostileInput(extractTags, { name: 'extractTags()', inputs, limitMs: 500 }));
});

test('patternAnalysis.analyzeRunPages on a page with a long run of spaces', {
  todo: 'Known slow: quadratic. A run of 30,000 spaces took 1.1 s, 60,000 took 5.0 s, 100,000 took 14.5 s, and the standard 2,000,000-space input takes minutes. The slow step is sanitizeImportHtml in lib/contentDisplayModels.js (the style/class attribute pattern), plus several detectors in lib/patternAnalysis.js.',
}, () => {
  const inputs = [{ name: 'long run of spaces', size: 40000, build: (n) => `a${' '.repeat(n)}b` }];
  report('patternAnalysis.analyzeRunPages', assertFastOnHostileInput((t) => analyzeRunPages([{ body_raw: t }]), { name: 'analyzeRunPages()', inputs, limitMs: 1000 }));
});
