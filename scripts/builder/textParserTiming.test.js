'use strict';

// Timing guard (SC-1164) applied to every server-side file that strips HTML or
// text taken from outside (an imported blog, a news feed, a fetched web page,
// an uploaded context file), so a page built to be slow cannot freeze the
// server through any of them. The helper is SC-1160's; each function is its
// own test, so a failure names the one function.
//
// Set TIMING_REPORT=1 to print the time of every function on every input.
const test = require('node:test');
const { assertFastOnHostileInput } = require('./timingGuard');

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

const TARGETS = [
  ['blogImportExtract.stripTags', stripTags],
  ['blogImportExtract.cleanBody', cleanBody],
  ['blogImportExtract.extractTags', extractTags],
  ['blogImportExtract.firstParagraphText', (t) => firstParagraphText(t, '')],
  ['newsFeeds.toPlainText', toPlainText],
  ['newsFeeds.parseFeed', parseFeed],
  ['directAcquire.stripHtml', directAcquire.stripHtml],
  ['directAcquire.stripStructuralHtml', directAcquire.stripStructuralHtml],
  ['builderPageContentExtract.htmlToPlainText', htmlToPlainText],
  ['blogAutoTag.stripHtml', blogAutoTag.stripHtml],
  ['contextReadout.htmlToText', (t) => htmlToText(t)],
];

for (const [name, fn] of TARGETS) {
  test(`${name} stays fast on large hostile input`, () => {
    report(name, assertFastOnHostileInput(fn, { name: `${name}()` }));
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
