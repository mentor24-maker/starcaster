'use strict';

/**
 * The <head> a client site's first HTML carries (SC-937).
 *
 * Until 2026-11-29 every page on every site sent `<title>Loading…</title>`
 * with no description and no canonical. These rules fail quietly — a wrong
 * canonical still answers 200 and still looks fine in a browser — so they are
 * pinned here.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const head = require('../../lib/publicSiteHead');
const crawl = require('../../lib/publicSiteCrawlFiles');

const WAVE = { id: 'p-wave', name: 'WaveCenter', domain: 'wavecenter.com' };
const MARINOFF = { id: 'p-bm', name: 'Brandon Marinoff', domain: 'brandonmarinoff.com' };

function textModule(html, extra = {}) {
  return { type: 'text', column: 'main', text: html, ...extra };
}

function page(slug, name, sections = []) {
  return { slug, name, layoutSections: sections };
}

const SHELL = '<!DOCTYPE html><html><head>\n  <title>Loading…</title>\n</head><body></body></html>';

// ---------------------------------------------------------------- title

test('an inner page is "<page> | <site>"', () => {
  assert.equal(head.buildTitle({ pageName: 'About', siteName: 'WaveCenter' }), 'About | WaveCenter');
});

test('the home page is the site name alone, or its page name if the site has none', () => {
  assert.equal(head.buildTitle({ pageName: 'Home', siteName: 'WaveCenter', isHome: true }), 'WaveCenter');
  assert.equal(head.buildTitle({ pageName: 'Home', siteName: '', isHome: true }), 'Home');
});

test('a page name that already carries the site name is not doubled', () => {
  assert.equal(
    head.buildTitle({ pageName: 'WaveCenter | Dane of Earth', siteName: 'WaveCenter' }),
    'WaveCenter | Dane of Earth',
  );
});

test('a blank page name falls back to the site name', () => {
  assert.equal(head.buildTitle({ pageName: '  ', siteName: 'WaveCenter' }), 'WaveCenter');
});

// ---------------------------------------------------------------- description

test('the description is the first text module\'s paragraph text, headings left out', () => {
  const p = page('about', 'About', [
    { modules: [{ type: 'heading', text: 'Big heading' }, { type: 'image' }] },
    { modules: [textModule('<h2>Who we are</h2><p>WaveCenter is a <a href="/x">platform</a>&nbsp;for&amp;with   people.</p>')] },
  ]);
  assert.equal(head.buildDescription(p), 'WaveCenter is a platform for&with people.');
});

test('a long description is cut on a word boundary, under the limit, with an ellipsis', () => {
  const words = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
  const out = head.buildDescription(page('x', 'X', [{ modules: [textModule(`<p>${words}</p>`)] }]));
  assert.ok(out.length <= head.DESCRIPTION_MAX, `length ${out.length}`);
  assert.ok(out.endsWith('…'));
  const body = out.slice(0, -1);
  assert.ok(words.startsWith(body) && words[body.length] === ' ', 'cut mid-word');
});

test('no text on the page means no description — never an empty or invented one', () => {
  const p = page('gallery', 'Gallery', [{ modules: [{ type: 'image' }, textModule('<h2>Only a heading</h2>')] }]);
  assert.equal(head.buildDescription(p), '');
  const html = head.applyHeadToShell(SHELL, head.buildHeadInfo({ project: WAVE, page: p, lookup: 'found', pathname: '/gallery' }));
  assert.ok(!/name="description"/.test(html), html);
});

test('header and footer (linked saved sections) are not the page\'s description', () => {
  const p = page('', 'Home', [
    { canonical: true, savedSectionId: 'saved_1', modules: [textModule('<p>Call us 555-0100</p>')] },
    { modules: [textModule('<p>The real first paragraph.</p>')] },
  ]);
  assert.equal(head.buildDescription(p), 'The real first paragraph.');
});

test('columns are read left to right, whatever order the modules were saved in', () => {
  const p = page('x', 'X', [{ modules: [
    textModule('<p>Right column.</p>', { column: 'right' }),
    textModule('<p>Left column.</p>', { column: 'left' }),
  ] }]);
  assert.equal(head.buildDescription(p), 'Left column.');
});

// ---------------------------------------------------------------- canonical

function info(project, p, pathname, extra = {}) {
  return head.buildHeadInfo({ project, page: p, lookup: 'found', pathname, ...extra });
}

test('the home page canonicalises to / — at / and at /home alike', () => {
  const home = page('home', 'Home');
  assert.equal(info(WAVE, home, '/').canonical, 'https://wavecenter.com/');
  assert.equal(info(WAVE, home, '/home').canonical, 'https://wavecenter.com/');
  assert.equal(info(WAVE, page('', 'Home'), '/').canonical, 'https://wavecenter.com/');
});

test('an inner page canonicalises to its own lower-case slug, no trailing slash', () => {
  assert.equal(info(WAVE, page('about-us', 'About'), '/About-Us/').canonical, 'https://wavecenter.com/about-us');
});

test('the canonical is the same string the sitemap lists for that page', () => {
  const pages = [page('', 'Home'), page('about-us', 'About')];
  const xml = crawl.buildSitemapXml(WAVE, pages, 'wavecenter.com');
  for (const p of pages) {
    const canonical = info(WAVE, p, `/${p.slug}`, { requestHost: 'wavecenter.com' }).canonical;
    assert.ok(xml.includes(`<loc>${canonical}</loc>`), `${canonical} not in sitemap`);
  }
});

test('a www. site keeps www.; a stranger\'s Host falls back to the stored domain', () => {
  assert.equal(info(MARINOFF, page('about-us', 'About'), '/about-us', { requestHost: 'www.brandonmarinoff.com' }).canonical,
    'https://www.brandonmarinoff.com/about-us');
  assert.equal(info(WAVE, page('about', 'About'), '/about', { requestHost: 'evil.example' }).canonical,
    'https://wavecenter.com/about');
});

test('tracking tags do not stop the canonical; a content query (a blog post) does', () => {
  const view = page('blog-post', 'Blog Post', [{ modules: [textModule('<p>Generic post page.</p>')] }]);
  assert.equal(info(WAVE, view, '/blog-post', { search: '?utm_source=x&gclid=1' }).canonical, 'https://wavecenter.com/blog-post');
  const post = info(WAVE, view, '/blog-post', { search: '?post=my-first-post' });
  assert.equal(post.canonical, '', 'every post would read as a duplicate of the post page');
  assert.equal(post.description, '');
});

test('a made-up address: site name, no canonical, noindex', () => {
  const missing = head.buildHeadInfo({ project: WAVE, page: null, lookup: 'missing', pathname: '/no-such-page' });
  assert.deepEqual(missing, { siteName: 'WaveCenter', ogType: 'website', image: '', title: 'WaveCenter', description: '', canonical: '', noindex: true });
});

test('a failed or slow lookup is not a missing page: site name only, and no noindex', () => {
  const failed = head.buildHeadInfo({ project: WAVE, page: null, lookup: 'failed', pathname: '/about' });
  assert.deepEqual(failed, { siteName: 'WaveCenter', ogType: 'website', image: '', title: 'WaveCenter', description: '', canonical: '', noindex: false });
});

test('a private page gets the site name and no canonical', () => {
  const priv = head.buildHeadInfo({ project: WAVE, page: null, lookup: 'private', pathname: '/admin-dashboard' });
  assert.equal(priv.title, 'WaveCenter');
  assert.equal(priv.canonical, '');
});

test('the Page Not Found page itself is never canonical and is noindex', () => {
  const nf = info(WAVE, page('page-not-found', 'Page Not Found'), '/page-not-found');
  assert.equal(nf.canonical, '');
  assert.equal(nf.noindex, true);
});

test('the bootstrap address reads the page from ?path=', () => {
  assert.equal(head.requestAddress('/_site/wavecenter.com', '?path=/About'), 'about');
  assert.equal(head.requestAddress('/home.html'), '');
});

// ---------------------------------------------------------------- escaping

test('a page name or text cannot break out of the head', () => {
  const p = page('tom', 'Tom & Jerry\'s <b>"best"</b></title><script>x()</script>', [
    { modules: [textModule('<p>&lt;script&gt;alert(1)&lt;/script&gt; "quoted"</p>')] },
  ]);
  const html = head.applyHeadToShell(SHELL, info(WAVE, p, '/tom'));
  assert.ok(!/<script>/i.test(html), html);
  assert.ok(!/<b>/.test(html), html);
  assert.ok(html.includes('<title>Tom &amp; Jerry&#39;s &lt;b&gt;&quot;best&quot;&lt;/b&gt;&lt;/title&gt;&lt;script&gt;x()&lt;/script&gt; | WaveCenter</title>'), html);
  assert.ok(html.includes('content="&lt;script&gt;alert(1)&lt;/script&gt; &quot;quoted&quot;"'), html);
  assert.equal((html.match(/<title>/g) || []).length, 1);
});

test('a $ pattern in a name is written literally, not as a replacement pattern', () => {
  const html = head.applyHeadToShell(SHELL, info(WAVE, page('x', "Price $& $' $1"), '/x'));
  assert.ok(html.includes("<title>Price $&amp; $&#39; $1 | WaveCenter</title>"), html);
});

// ---------------------------------------------------------------- the shell

test('the shell replaces Loading… and carries all three tags', () => {
  const p = page('', 'Home', [{ modules: [textModule('<p>Hello there.</p>')] }]);
  const html = head.applyHeadToShell(SHELL, info(WAVE, p, '/'));
  assert.ok(!html.includes('Loading…'));
  assert.ok(html.includes('<title>WaveCenter</title>'));
  assert.ok(html.includes('<meta name="description" content="Hello there." />'));
  assert.ok(html.includes('<link rel="canonical" href="https://wavecenter.com/" />'));
});

test('the real site template has the title the server replaces', () => {
  const template = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'static-pages', 'site.html'), 'utf8');
  const html = head.applyHeadToShell(template, { title: 'WaveCenter', description: '', canonical: '', noindex: false });
  assert.ok(html.includes('<title>WaveCenter</title>'));
  assert.ok(!html.includes('Loading…</title>'));
});

// ---------------------------------------------------------------- the handler

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; },
    end(body) { this.body = String(body ?? ''); },
  };
}

function handlers(lookupPage, headLookupTimeoutMs = 1200) {
  const { createPublicSitePageHandlers } = require('../../routes/publicSitePages');
  return createPublicSitePageHandlers({ isRegisteredApiPath: () => false, lookupPage, headLookupTimeoutMs });
}

const fakeReq = (url, host = 'wavecenter.com') => ({ url, headers: { host } });

test('the page handler sends the page\'s head in the first HTML', async () => {
  let asked = null;
  const h = handlers(async (projectId, address) => {
    asked = [projectId, address];
    return { lookup: 'found', page: page('about', 'About', [{ modules: [textModule('<p>About us.</p>')] }]) };
  });
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/about?utm_source=x'), '/about');
  assert.deepEqual(asked, ['p-wave', 'about']);
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('<title>About | WaveCenter</title>'), res.body.slice(0, 400));
  assert.ok(res.body.includes('<link rel="canonical" href="https://wavecenter.com/about" />'));
  assert.ok(res.body.includes('window.__SITE_CONFIG__'));
});

test('a lookup that hangs still sends the shell, on time, with the site name', async () => {
  const h = handlers(() => new Promise(() => {}), 50);
  const res = fakeRes();
  const started = Date.now();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/about'), '/about');
  assert.ok(Date.now() - started < 1000, 'waited for a lookup that never answers');
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('<title>WaveCenter</title>'));
  assert.ok(!res.body.includes('rel="canonical"'));
  assert.ok(!res.body.includes('noindex'), 'a slow lookup is not a missing page');
});

test('a lookup that throws still sends the shell', async () => {
  const h = handlers(() => { throw new Error('database down'); });
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/about'), '/about');
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('<title>WaveCenter</title>'));
});

// ---------------------------------------------------------------- the status (SC-940)
//
// A wrong address used to answer 200, which tells Google a page exists there.
// Only a lookup that clearly said "no such page" may turn that into a 404: a
// wrong 404 on a real page pushes it out of Google.

const NOINDEX_TAG = '<meta name="robots" content="noindex" />';

test('an address with no page answers 404, with the site shell and noindex', async () => {
  const h = handlers(async () => ({ lookup: 'missing', page: null }));
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/no-such-page'), '/no-such-page');
  assert.equal(res.statusCode, 404);
  const headPart = res.body.slice(0, res.body.indexOf('</head>'));
  assert.ok(headPart.includes(NOINDEX_TAG), headPart);
  assert.equal(res.body.split(NOINDEX_TAG).length - 1, 1, 'noindex written once');
  // The body is the site itself, so the browser still draws its own Page Not Found page.
  assert.ok(res.body.includes('window.__SITE_CONFIG__'));
  assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
});

test('the bootstrap address with ?path= naming no page also answers 404', async () => {
  const h = handlers(async () => ({ lookup: 'missing', page: null }));
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/_site/wavecenter.com?path=/gone'), '/_site/wavecenter.com');
  assert.equal(res.statusCode, 404);
});

test('a real published page answers 200 with no noindex', async () => {
  const h = handlers(async () => ({ lookup: 'found', page: page('about', 'About') }));
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/about'), '/about');
  assert.equal(res.statusCode, 200);
  assert.ok(!res.body.includes('noindex'));
});

test('the home page answers 200 whether or not the site has a home page', async () => {
  for (const [url, pathname] of [['/api', '/'], ['/api/home', '/home']]) {
    for (const answer of [{ lookup: 'missing', page: null }, { lookup: 'found', page: page('home', 'Home') }]) {
      const h = handlers(async () => answer);
      const res = fakeRes();
      await h.servePublicSiteHtml(res, WAVE, fakeReq(url), pathname);
      assert.equal(res.statusCode, 200, `${pathname} with lookup ${answer.lookup}`);
    }
  }
});

test('a failed, thrown or slow lookup never answers 404', async () => {
  const cases = [
    handlers(async () => ({ lookup: 'failed', page: null })),
    handlers(() => { throw new Error('database down'); }),
    handlers(() => new Promise(() => {}), 50),
  ];
  for (const h of cases) {
    const res = fakeRes();
    await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/about'), '/about');
    assert.equal(res.statusCode, 200);
  }
});

test('a private page\'s address answers 200', async () => {
  const h = handlers(async () => ({ lookup: 'private', page: null }));
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/admin-dashboard'), '/admin-dashboard');
  assert.equal(res.statusCode, 200);
});

test('a ?post= address on a page that exists answers 200, even for a post that does not', async () => {
  const { createPublicSitePageHandlers } = require('../../routes/publicSitePages');
  const h = createPublicSitePageHandlers({
    isRegisteredApiPath: () => false,
    lookupPage: async () => ({ lookup: 'found', page: page('blog', 'Blog') }),
    lookupPost: async () => null,
  });
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/blog?post=no-such-post'), '/blog');
  assert.equal(res.statusCode, 200);
});

// ---------------------------------------------------------------- share tags (SC-941)
//
// A chat app or social post draws a link preview from the first HTML. The card
// must name the same page the page names, so every value comes from the head
// above, never worked out again.

const LOGO = 'https://cdn.example.com/wave-logo.png';
const WAVE_LOGO = { ...WAVE, logoDataUrl: LOGO };

function metaContent(html, attr, key) {
  const m = html.match(new RegExp(`<meta ${attr}="${key.replace(/[.:]/g, '\\$&')}" content="([^"]*)" />`));
  return m ? m[1] : null;
}

test('a normal page carries the share tags, and og:title / og:url match <title> and the canonical byte for byte', () => {
  const p = page('about', 'About & "Us"', [{ modules: [textModule('<p>We teach <surf> & more.</p>')] }]);
  const html = head.applyHeadToShell(SHELL, info(WAVE_LOGO, p, '/about'));
  const titleText = html.match(/<title>([^<]*)<\/title>/)[1];
  const canonical = html.match(/<link rel="canonical" href="([^"]*)" \/>/)[1];
  assert.equal(metaContent(html, 'property', 'og:title'), titleText);
  assert.equal(metaContent(html, 'property', 'og:url'), canonical);
  assert.equal(metaContent(html, 'property', 'og:description'), metaContent(html, 'name', 'description'));
  assert.equal(metaContent(html, 'property', 'og:site_name'), 'WaveCenter');
  assert.equal(metaContent(html, 'property', 'og:type'), 'website');
  assert.equal(metaContent(html, 'property', 'og:image'), LOGO);
  assert.equal(metaContent(html, 'name', 'twitter:image'), LOGO);
  assert.equal(metaContent(html, 'name', 'twitter:card'), 'summary_large_image');
});

test('a title or description with " < & comes out escaped in the share tags', () => {
  const p = page('x', 'Tom & "Jerry" <b>', [{ modules: [textModule('<p>&lt;script&gt; "q" &amp; co</p>')] }]);
  const html = head.applyHeadToShell(SHELL, info(WAVE, p, '/x'));
  assert.equal(metaContent(html, 'property', 'og:title'), 'Tom &amp; &quot;Jerry&quot; &lt;b&gt; | WaveCenter');
  assert.equal(metaContent(html, 'property', 'og:description'), '&lt;script&gt; &quot;q&quot; &amp; co');
  assert.ok(!/<script>/i.test(html), html);
  assert.ok(!/<b>/.test(html), html);
});

test('a site name or image address with " < & is escaped too', () => {
  const odd = { ...WAVE, name: 'A&B "<Co>"', logoDataUrl: 'https://x.example/l.png?a=1&b="2"' };
  const lines = head.renderShareTags(head.buildHeadInfo({ project: odd, page: page('', 'Home'), lookup: 'found', pathname: '/' }));
  const joined = lines.join('\n');
  assert.ok(joined.includes('content="A&amp;B &quot;&lt;Co&gt;&quot;"'), joined);
  assert.ok(!/content="[^"]*"[^ /]/.test(joined), joined);
  assert.ok(!joined.includes('<Co>'), joined);
});

test('no canonical means no og:url; no description means no og:description', () => {
  const cases = [
    head.buildHeadInfo({ project: WAVE_LOGO, page: null, lookup: 'private', pathname: '/admin-dashboard' }),
    head.buildHeadInfo({ project: WAVE_LOGO, page: null, lookup: 'failed', pathname: '/about' }),
    info(WAVE_LOGO, page('blog-post', 'Blog Post', [{ modules: [textModule('<p>Generic.</p>')] }]), '/blog-post', { search: '?event=x' }),
  ];
  for (const c of cases) {
    const html = head.applyHeadToShell(SHELL, c);
    assert.equal(metaContent(html, 'property', 'og:url'), null, html);
    assert.equal(metaContent(html, 'property', 'og:description'), null, html);
    assert.ok(metaContent(html, 'property', 'og:title'), 'the card still has a title');
  }
});

test('a data: logo gives no og:image, and the card is then "summary"', () => {
  const dataLogo = { ...WAVE, logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
  const html = head.applyHeadToShell(SHELL, info(dataLogo, page('about', 'About'), '/about'));
  assert.equal(metaContent(html, 'property', 'og:image'), null);
  assert.equal(metaContent(html, 'name', 'twitter:image'), null);
  assert.equal(metaContent(html, 'name', 'twitter:card'), 'summary');
});

test('picture addresses: absolute kept, site-relative made absolute, /api/ and data: dropped', () => {
  const origin = 'https://wavecenter.com';
  assert.equal(head.shareImageUrl('https://cdn.x/a.png', origin), 'https://cdn.x/a.png');
  assert.equal(head.shareImageUrl('/images/logo.png', origin), 'https://wavecenter.com/images/logo.png');
  assert.equal(head.shareImageUrl('/images/logo.png', ''), '', 'no origin, no way to make it absolute');
  assert.equal(head.shareImageUrl('/api/assets/abc/file', origin), '', 'signed-in only, fenced off client domains');
  assert.equal(head.shareImageUrl('//evil.example/x.png', origin), '');
  assert.equal(head.shareImageUrl('data:image/png;base64,AAAA', origin), '');
  assert.equal(head.shareImageUrl('javascript:alert(1)', origin), '');
  assert.equal(head.shareImageUrl('', origin), '');
});

test('the page handler writes the share tags in the first HTML', async () => {
  const h = handlers(async () => ({ lookup: 'found', page: page('about', 'About') }));
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE_LOGO, fakeReq('/api/about', 'www.wavecenter.com'), '/about');
  const headPart = res.body.slice(0, res.body.indexOf('</head>'));
  assert.equal(metaContent(headPart, 'property', 'og:url'), 'https://www.wavecenter.com/about');
  assert.equal(metaContent(headPart, 'property', 'og:title'), 'About | WaveCenter');
  assert.equal(metaContent(headPart, 'property', 'og:image'), LOGO);
  assert.equal(headPart.split('og:title').length - 1, 1, 'written once');
});
