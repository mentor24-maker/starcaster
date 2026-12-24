'use strict';

// lib/linearHtmlStrip.js (SC-1164) replaces patterns that are slow on hostile pages.
// It is only safe if it returns exactly what the patterns returned, so every
// case here is checked against the literal pattern it stands in for.
const test = require('node:test');
const assert = require('node:assert/strict');
const { replaceTags, replaceBlocks, replaceBlock, trimBlanksBeforeNewlines } = require('../../lib/linearHtmlStrip');

const FRAGMENTS = ['<', '>', '<>', '<script>', '</script>', '<SCRIPT x=1>', '</Script >', '<style>', '</style>', '</style >', '<scripty>', '<p>', '</p>', 'a', 'b', ' ', '  ', '\n', ' \n', '\t', '&amp;', '"', "'", '<!--', '-->', '<div '];

function* samples(count = 20000) {
  let seed = 4242;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let k = 0; k < count; k++) {
    const length = 1 + Math.floor(rnd() * 14);
    let text = '';
    for (let i = 0; i < length; i++) text += FRAGMENTS[Math.floor(rnd() * FRAGMENTS.length)];
    yield text;
  }
}

test('replaceTags matches /<[^>]*>/g', () => {
  for (const text of samples()) assert.equal(replaceTags(text, ' '), text.replace(/<[^>]*>/g, ' '), JSON.stringify(text));
});

test('replaceTags with nonEmpty matches /<[^>]+>/g', () => {
  for (const text of samples()) assert.equal(replaceTags(text, ' ', true), text.replace(/<[^>]+>/g, ' '), JSON.stringify(text));
});

test('replaceBlock matches /<script[\\s\\S]*?<\\/script>/gi and the style form', () => {
  for (const text of samples()) {
    assert.equal(replaceBlock(text, 'script'), text.replace(/<script[\s\S]*?<\/script>/gi, ' '), JSON.stringify(text));
    assert.equal(replaceBlock(text, 'style', ''), text.replace(/<style[\s\S]*?<\/style>/gi, ''), JSON.stringify(text));
  }
});

test('replaceBlocks matches the two-name patterns with a word boundary and with an attribute opener', () => {
  for (const text of samples()) {
    assert.equal(
      replaceBlocks(text, ['script', 'style'], { opening: '\\b', closing: '\\s*>' }),
      text.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' '),
      JSON.stringify(text),
    );
    assert.equal(
      replaceBlocks(text, ['script', 'style'], { opening: '[^>]*>' }),
      text.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' '),
      JSON.stringify(text),
    );
  }
});

test('trimBlanksBeforeNewlines matches /[ \\t]+\\n/g', () => {
  for (const text of samples()) assert.equal(trimBlanksBeforeNewlines(text), text.replace(/[ \t]+\n/g, '\n'), JSON.stringify(text));
});

// ── The span helpers (SC-1164, review round 2) ───────────────────────────────
// Each function below is checked against the literal pattern it replaced,
// copied here, on random pages built from the tags that function looks for.
const { unwrapCdata } = require('../../lib/linearHtmlStrip');
const { cleanBody, firstParagraphText, stripTags } = require('../../lib/blogImportExtract');
const { firstTag, atomLink } = require('../../lib/newsFeeds');

const TAG_FRAGMENTS = [
  '<p>', '<p ', '<P class="entry-meta">', '<p class="byline x">', '<p class=\'posted-on\'>', '<span class="entry-author">', '<span class="entry-date" ',
  '</p>', '</P>', '</span>', '<p>Filed Under:', '<p> Tagged With:', '<time>', '<time datetime="x">', '</time>', '<img src="', '<img src="https://pixel.wp.com/x.gif">',
  '<img alt="a" src=\'/g.gif\' />', 'pixel.wp.com', '/g.gif', '">', '"', "'", '>', '<', ' ', '\n', 'word', 'class="entry-meta', '<![CDATA[', ']]>', 'x',
  '<item>', '</item>', '<item ', '</item >', '<entry>', '</entry>', '<title>', '</title>', '<title ', '<link ', '<link href="a"/>', '<link rel="self" href="b">', '<link>', '</link>', '<link/>',
  '<p class="entry-meta" ', 'class="entry-meta > ', '<p class="entry-meta" x="', '<img src="pixel.wp.com" ', '<img src="pixel.wp.com"/',
  '<description>', '</description>', '<TITLE x=1>', '</title >', '<titles>', 'A longer sentence so a paragraph is over forty characters long. ',
];

function* tagSamples(count = 30000) {
  let seed = 977;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let k = 0; k < count; k++) {
    const length = 1 + Math.floor(rnd() * 16);
    let text = '';
    for (let i = 0; i < length; i++) text += TAG_FRAGMENTS[Math.floor(rnd() * TAG_FRAGMENTS.length)];
    yield text;
  }
}

const legacyCleanBody = (html) => String(html || '')
  .replace(/<(p|span)\b[^>]*class=["'][^"']*(entry-meta|posted-on|byline|entry-author|entry-date)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi, '')
  .replace(/<p\b[^>]*>\s*(?:Filed Under:|Tagged With:)[\s\S]*?<\/p>/gi, '')
  .replace(/<time\b[^>]*>[\s\S]*?<\/time>/gi, '')
  .replace(/<img\b[^>]*src=["'][^"']*(pixel\.wp\.com|\/g\.gif)[^"']*["'][^>]*\/?>/gi, '')
  .replace(/^\s+/, '');

// firstParagraphText as it was written before this change (EXCERPT_MAX_CHARS is its own constant, so only the unclipped path is compared).
const legacyFirstParagraphText = (html, skipText) => {
  const pRe = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  const skip = String(skipText || '').trim().toLowerCase();
  let match;
  while ((match = pRe.exec(html)) !== null) {
    const text = stripTags(match[1]);
    if (text.length < 40) continue;
    if (skip && text.trim().toLowerCase() === skip) continue;
    return text;
  }
  return '';
};

const legacyFirstTag = (block, names) => {
  for (const name of names) {
    const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}\\s*>`, 'i'));
    if (m) return m[1];
  }
  return '';
};

const legacyAtomLink = (block) => {
  const links = [...block.matchAll(/<link\b([^>]*?)\/?>/gi)].map((m) => m[1]);
  const attr = (attrs, name) => {
    const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
    return m ? (m[2] ?? m[3] ?? '') : '';
  };
  const alternate = links.find((a) => !attr(a, 'rel') || attr(a, 'rel').toLowerCase() === 'alternate') ?? links[0];
  return alternate ? attr(alternate, 'href') : '';
};

test('unwrapCdata matches /<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>/g', () => {
  for (const text of tagSamples()) assert.equal(unwrapCdata(text), text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'), JSON.stringify(text));
});

test('cleanBody returns what its four patterns returned', () => {
  for (const text of tagSamples()) assert.equal(cleanBody(text), legacyCleanBody(text), JSON.stringify(text));
});

test('cleanBody backs up to a shorter opener the way the pattern did (review of round 3)', () => {
  // The byline opener can end in more than one place (a `>` inside a quoted class value);
  // with nothing to close the longest, the old pattern matched the shorter one.
  for (const text of [
    '<p class="entry-meta" class="entry-meta > </p> ">tail',
    '<span class="byline" class="byline > </span> ">x',
    '<p class="entry-meta" class="entry-meta > </p> "> a </p> end',
    '<p class="entry-meta" </p>',
    '<p class="entry-meta" x="</p>',
    '<img src="pixel.wp.com" src="a">tail',
    '<img src="pixel.wp.com" <img src="pixel.wp.com">tail',
  ]) assert.equal(cleanBody(text), legacyCleanBody(text), JSON.stringify(text));
  assert.equal(cleanBody('<p class="entry-meta" class="entry-meta > </p> ">tail'), '">tail');
});

test('cleanBody steps over openers that share a failed class attribute without changing what it returns (round 4)', () => {
  // When the ordinary pattern fails at one opener, same-name openers before the next `>` fail too.
  // Mixed p/span openers must keep each name's own closer.
  for (const text of [
    '<p <p <p class="entry-meta > </p> ">tail',
    "<span <span class='byline > </span> '>tail",
    '<span <p <span class="byline > </p> </span> ">tail',
    '<p <span <p class="entry-meta > </span> </p> ">tail',
    '<p <p class="entry-meta > </p> "> x </p> end',
    '<p class="byline</p>"',
  ]) assert.equal(cleanBody(text), legacyCleanBody(text), JSON.stringify(text));
});

test('firstParagraphText returns the paragraph the pattern found', () => {
  for (const text of tagSamples()) {
    assert.equal(firstParagraphText(text, ''), legacyFirstParagraphText(text, ''), JSON.stringify(text));
    assert.equal(firstParagraphText(text, 'a longer sentence so a paragraph is over forty characters long.'), legacyFirstParagraphText(text, 'a longer sentence so a paragraph is over forty characters long.'), JSON.stringify(text));
  }
});

test('firstTag matches the pattern it replaced, for every tag the feed reader asks for', () => {
  for (const text of tagSamples()) {
    for (const names of [['title'], ['link'], ['description', 'summary'], ['pubDate', 'published']]) {
      assert.equal(firstTag(text, names), legacyFirstTag(text, names), `${names} ${JSON.stringify(text)}`);
    }
  }
});

test('atomLink matches the pattern it replaced', () => {
  for (const text of tagSamples()) assert.equal(atomLink(text), legacyAtomLink(text), JSON.stringify(text));
});

test('lazySpans finds the same <item> and <entry> blocks the feed reader pattern did', () => {
  const { lazySpans } = require('../../lib/linearHtmlStrip');
  for (const name of ['item', 'entry']) {
    const legacy = (text) => [...text.matchAll(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}\\s*>`, 'gi'))].map((m) => m[1]);
    const mine = (text) => [...lazySpans(text, { candidate: `<${name}\\b`, opener: `<${name}\\b[^>]*>`, closer: () => `<\\/${name}\\s*>`, exactEnd: true })].map((s) => text.slice(s.bodyStart, s.bodyEnd));
    for (const text of tagSamples()) assert.deepEqual(mine(text), legacy(text), JSON.stringify(text));
  }
});
