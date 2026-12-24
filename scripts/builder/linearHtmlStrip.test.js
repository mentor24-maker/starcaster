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
