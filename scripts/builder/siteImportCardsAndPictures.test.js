'use strict';

/**
 * SC-1115: Site Import built Press Play's home page with every card opening
 * the PREVIOUS card's article, card links still on the old site, and pictures
 * inside a text block left on the old site (where the page cleaner removes
 * them). Fed small made-up pages, the real mapper must:
 *   1. give each card its own link, with "Explore all" belonging to none;
 *   2. point card links at the new site, leaving other sites alone;
 *   3. show a text block's picture from our stored copy, and name any picture
 *      with no copy in the import report.
 * Node suite, not vitest: it needs the built lib/site-import/dist/map.js.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { mapSite } = require('../../lib/site-import/dist/map.js');

const SOURCE = 'https://www.example.com/';
let seq = 0;
const el = (cls, html, text = '') => ({
  sourceId: `e${seq++}`, class: cls, html, textContent: text, textLength: text.length,
  computedStyles: {}, documentPosition: seq, depth: 1, assetRefs: [],
});
const heading = (t) => el('heading', `<h3>${t}</h3>`, t);
const link = (href, t) => el('link', `<a href="${href}">${t}</a>`, t);
const image = (src) => el('image', `<img src="${src}" alt="">`);
const text = (t) => el('text', `<p>${t}</p>`, t);
const asset = (id, url, stored) => ({
  id, originalUrl: url, storageUrl: stored, contentHash: id, mimeType: 'image/png', byteSize: 1,
  altText: '', referencedBy: [], status: stored ? 'downloaded' : 'failed', error: '',
});

const names = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta'];

function siteWith(elements, assets = []) {
  seq = 0;
  return {
    irVersion: '1', jobId: 'job', sourceUrl: SOURCE, capturedAt: '2026-12-17T00:00:00Z',
    pages: [{
      url: SOURCE, path: '/', title: 'Home', metaDescription: '', ogTags: {}, canonicalUrl: '', lang: 'en',
      sections: [{ sourceId: 's1', type: 'unknown', screenshot: '', elements: elements() }],
      screenshots: { desktop: '', tablet: '', mobile: '' },
    }],
    assets,
    taxonomy: { navs: [], pageOrder: ['/'] },
    rawTokens: { colors: [], fontSizes: [], fontFamilies: [], spacing: [] },
  };
}
const map = (ir) => mapSite(ir, { existingSlugs: [] });
const modulesOf = (out) => out.pages[0].sections.flatMap((s) => s.modules);

function cardRow() {
  return [
    heading('Journal'),
    link('https://www.example.com/articles/', 'Explore all articles'),
    ...names.flatMap((n) => [
      image(`https://www.example.com/${n}.png`),
      heading(`Card ${n}`),
      text(`About ${n}`),
      link(`https://www.example.com/${n}/`, 'Read'),
    ]),
  ];
}

test('each card keeps its own link; "Explore all" belongs to no card', () => {
  const out = map(siteWith(cardRow));
  const cards = JSON.parse(modulesOf(out).find((m) => m.type === 'feature-cards').settings.cards);
  assert.equal(cards.length, 6);
  cards.forEach((card, i) => {
    assert.equal(card.title, `Card ${names[i]}`);
    assert.equal(card.linkUrl, `/${names[i]}`, `card "${card.title}" carries another card's link`);
  });
  assert.ok(!cards.some((c) => /articles/.test(c.linkUrl)));
});

test('card links point at the new site; another site is left alone', () => {
  const out = map(siteWith(() => {
    const row = cardRow();
    const last = row[row.length - 1];
    last.html = '<a href="https://other.org/story">Read</a>';
    return row;
  }));
  const cards = JSON.parse(modulesOf(out).find((m) => m.type === 'feature-cards').settings.cards);
  assert.equal(cards[0].linkUrl, '/alpha');
  assert.ok(cards.every((c) => !c.linkUrl.includes('www.example.com')));
  assert.equal(cards[5].linkUrl, 'https://other.org/story');
});

test('a text block picture shows our stored copy; one with no copy is reported', () => {
  const ir = siteWith(
    () => [
      text('Make curiosity a habit'),
      el('text', '<p><img src="https://www.example.com/wp-content/uploads/game.png" srcset="https://www.example.com/wp-content/uploads/game.png 1x" alt="game"><img src="https://www.example.com/lost.png" alt="lost"></p>', 'Make curiosity a habit game'),
    ],
    [asset('a1', 'https://www.example.com/wp-content/uploads/game.png', 'https://store.test/game-copy.png')]
  );
  const out = map(ir);
  const html = modulesOf(out).filter((m) => m.type === 'text').map((m) => m.text).join('\n');
  assert.match(html, /src="https:\/\/store\.test\/game-copy\.png"/);
  assert.match(html, /srcset="https:\/\/store\.test\/game-copy\.png 1x"/);
  assert.ok(!html.includes('wp-content/uploads/game.png'));
  assert.deepEqual(out.report.textPictures.map((p) => p.src), ['https://www.example.com/lost.png']);
});

test('cards whose own link comes first keep it, even with a "See all" link after the row', () => {
  const out = map(siteWith(() => [
    heading('Journal'),
    ...['a', 'b', 'c'].flatMap((n) => [
      link(`https://www.example.com/${n}/`, 'Category'),
      image(`https://www.example.com/${n}.png`),
      heading(`Card ${n}`),
      text(`About ${n}`),
    ]),
    link('https://www.example.com/all/', 'See all'),
  ]));
  const cards = JSON.parse(modulesOf(out).find((m) => m.type === 'feature-cards').settings.cards);
  assert.deepEqual(cards.map((c) => c.linkUrl), ['/a', '/b', '/c']);
});

test('lazy-load pictures and srcset addresses with commas are handled', () => {
  const ir = siteWith(
    () => [
      text('Intro'),
      el('text', '<p><img data-src="https://www.example.com/g.png" src="https://www.example.com/g.png" srcset="https://cdn.x/w_300,h_200/a.jpg 1x, https://www.example.com/g.png 2x"></p>', 'Intro g'),
    ],
    [asset('a1', 'https://www.example.com/g.png', 'https://store.test/g-copy.png')]
  );
  const html = modulesOf(map(ir)).filter((m) => m.type === 'text').map((m) => m.text).join('\n');
  assert.match(html, /\ssrc="https:\/\/store\.test\/g-copy\.png"/);
  assert.match(html, /w_300,h_200\/a\.jpg 1x, https:\/\/store\.test\/g-copy\.png 2x/);
});
