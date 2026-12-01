'use strict';

/**
 * A blog post's own head in the first HTML (SC-938).
 *
 * Every post opens on ONE post page with `?post=<slug>`. SC-937 left such an
 * address with the post page's title and no canonical; this gives a published
 * post of the site's own project its own title, description and canonical.
 * The hazards are quiet ones — a draft's title, or another site's post, in a
 * visitor's HTML — so the published and project checks are pinned here.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const head = require('../../lib/publicSiteHead');

const WAVE = { id: 'p-wave', name: 'WaveCenter', domain: 'wavecenter.com' };
const VIEW = {
  slug: 'blog-post',
  name: 'Blog Post',
  layoutSections: [{ modules: [{ type: 'text', column: 'main', text: '<p>Generic post page.</p>' }] }],
};

function post(slug, extra = {}) {
  return {
    slug,
    projectId: 'p-wave',
    status: 'published',
    title: `Plain ${slug}`,
    excerpt: `<p>Excerpt of ${slug}.</p>`,
    seoTitle: '',
    seoDescription: '',
    ...extra,
  };
}

function info(p, search, extra = {}) {
  return head.buildHeadInfo({
    project: WAVE, page: VIEW, lookup: 'found', pathname: '/blog-post', search, post: p, ...extra,
  });
}

// ---------------------------------------------------------------- the rules

test('two published posts get two different titles and two different canonicals', () => {
  const a = info(post('first-post'), '?post=first-post');
  const b = info(post('second-post'), '?post=second-post');
  assert.equal(a.title, 'Plain first-post | WaveCenter');
  assert.equal(b.title, 'Plain second-post | WaveCenter');
  assert.equal(a.canonical, 'https://wavecenter.com/blog-post?post=first-post');
  assert.equal(b.canonical, 'https://wavecenter.com/blog-post?post=second-post');
});

test('the SEO title and SEO description are used when set', () => {
  const out = info(post('p', { seoTitle: 'Best Waves 2026', seoDescription: 'Where to surf this year.' }), '?post=p');
  assert.equal(out.title, 'Best Waves 2026 | WaveCenter');
  assert.equal(out.description, 'Where to surf this year.');
});

test('a blank SEO title falls back to the title; a blank SEO description to the excerpt, HTML stripped', () => {
  const out = info(post('p', { seoTitle: '  ', seoDescription: '' }), '?post=p');
  assert.equal(out.title, 'Plain p | WaveCenter');
  assert.equal(out.description, 'Excerpt of p.');
});

test('no SEO description and no excerpt: no description, never the post page\'s generic text', () => {
  const out = info(post('p', { excerpt: '' }), '?post=p');
  assert.equal(out.description, '');
  assert.equal(out.canonical, 'https://wavecenter.com/blog-post?post=p');
});

test('a long description is cut to the same limit pages use', () => {
  const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
  const out = info(post('p', { seoDescription: long }), '?post=p');
  assert.ok(out.description.length <= head.DESCRIPTION_MAX, `length ${out.description.length}`);
  assert.ok(out.description.endsWith('…'));
});

test('the canonical keeps post and drops every other parameter', () => {
  const out = info(post('p'), '?post=p&utm_source=y&page=2');
  assert.equal(out.canonical, 'https://wavecenter.com/blog-post?post=p');
});

test('the slug is URL-encoded in the canonical', () => {
  const out = info(post('a b&c'), `?post=${encodeURIComponent('a b&c')}`);
  assert.equal(out.canonical, 'https://wavecenter.com/blog-post?post=a%20b%26c');
});

test('a draft gets the post page\'s head — its title never reaches the HTML', () => {
  const draft = post('secret', { status: 'draft', title: 'Unannounced merger', seoTitle: 'Unannounced merger' });
  const out = info(draft, '?post=secret');
  assert.deepEqual(out, info(null, '?post=secret'));
  assert.equal(out.title, 'Blog Post | WaveCenter');
  assert.equal(out.canonical, '');
  const html = head.applyHeadToShell('<html><head><title>Loading…</title></head></html>', out);
  assert.ok(!/merger/i.test(html), html);
});

test('another project\'s post gets the post page\'s head', () => {
  const theirs = post('p', { projectId: 'p-other', title: 'Their post' });
  const out = info(theirs, '?post=p');
  assert.equal(out.title, 'Blog Post | WaveCenter');
  assert.equal(out.canonical, '');
  assert.equal(info(post('p', { projectId: '' }), '?post=p').canonical, '', 'an unstamped post is not this project\'s');
});

test('no post found: the post page\'s head, as SC-937 gives it', () => {
  const out = info(null, '?post=no-such-post');
  assert.deepEqual(out, { siteName: 'WaveCenter', ogType: 'website', image: '', title: 'Blog Post | WaveCenter', description: '', canonical: '', noindex: false });
});

test('a post title cannot break out of the head', () => {
  const out = info(post('p', { seoTitle: '</title><script>alert(1)</script>' }), '?post=p');
  const html = head.applyHeadToShell('<html><head><title>Loading…</title></head></html>', out);
  assert.ok(!/<script>/i.test(html), html);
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

function handlers(lookupPost, headLookupTimeoutMs = 1200) {
  const { createPublicSitePageHandlers } = require('../../routes/publicSitePages');
  return createPublicSitePageHandlers({
    isRegisteredApiPath: () => false,
    lookupPage: async () => ({ lookup: 'found', page: VIEW }),
    lookupPost,
    headLookupTimeoutMs,
  });
}

const fakeReq = (url) => ({ url, headers: { host: 'wavecenter.com' } });

test('the handler reads the post in the site\'s project and sends its head', async () => {
  let asked = null;
  const h = handlers(async (projectId, slug) => {
    asked = [projectId, slug];
    return post('first-post', { seoTitle: 'First!' });
  });
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/blog-post?post=first-post&utm_source=x'), '/blog-post');
  assert.deepEqual(asked, ['p-wave', 'first-post']);
  assert.ok(res.body.includes('<title>First! | WaveCenter</title>'), res.body.slice(0, 400));
  assert.ok(res.body.includes('<link rel="canonical" href="https://wavecenter.com/blog-post?post=first-post" />'));
  assert.equal(res.headers['x-site-head'], 'post');
});

test('no ?post= means no post read at all', async () => {
  let called = false;
  const h = handlers(async () => { called = true; return null; });
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/blog-post'), '/blog-post');
  assert.equal(called, false);
});

test('a post read that hangs still sends the page on time, with the post page\'s head', async () => {
  const h = handlers(() => new Promise(() => {}), 50);
  const res = fakeRes();
  const started = Date.now();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/blog-post?post=x'), '/blog-post');
  assert.ok(Date.now() - started < 1000, 'waited for a post read that never answers');
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('<title>Blog Post | WaveCenter</title>'));
  assert.ok(!res.body.includes('rel="canonical"'));
});

test('a post read that throws still sends the page with the post page\'s head', async () => {
  const h = handlers(() => { throw new Error('database down'); });
  const res = fakeRes();
  await h.servePublicSiteHtml(res, WAVE, fakeReq('/api/blog-post?post=x'), '/blog-post');
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('<title>Blog Post | WaveCenter</title>'));
});

// ---------------------------------------------------------------- share card (SC-941)

const LOGO = 'https://cdn.example.com/wave-logo.png';

test('a published post is an article with its featured image; the logo when it has none', () => {
  const project = { ...WAVE, logoDataUrl: LOGO };
  const withImage = info(post('p', { featuredImageUrl: 'https://blob.example/p.jpg' }), '?post=p', { project });
  assert.equal(withImage.ogType, 'article');
  assert.equal(withImage.image, 'https://blob.example/p.jpg');
  const lines = head.renderShareTags(withImage).join('\n');
  assert.ok(lines.includes('<meta property="og:type" content="article" />'), lines);
  assert.ok(lines.includes('<meta property="og:image" content="https://blob.example/p.jpg" />'), lines);
  assert.ok(lines.includes('<meta property="og:url" content="https://wavecenter.com/blog-post?post=p" />'), lines);
  const noImage = info(post('p'), '?post=p', { project });
  assert.equal(noImage.ogType, 'article');
  assert.equal(noImage.image, LOGO);
  const dataImage = info(post('p', { featuredImageUrl: 'data:image/png;base64,AA' }), '?post=p', { project });
  assert.equal(dataImage.image, LOGO, 'an unusable featured image falls back to the logo');
});

test('a draft or another project\'s post never lends its picture or the article type', () => {
  const project = { ...WAVE, logoDataUrl: LOGO };
  for (const p of [post('p', { status: 'draft', featuredImageUrl: 'https://blob.example/d.jpg' }),
    post('p', { projectId: 'p-other', featuredImageUrl: 'https://blob.example/o.jpg' })]) {
    const out = info(p, '?post=p', { project });
    assert.equal(out.ogType, 'website');
    assert.equal(out.image, LOGO);
  }
});
