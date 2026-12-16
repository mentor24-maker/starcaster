'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ADMIN_MENU_ITEMS,
  ADMIN_HEADER_SECTION_NAME,
  ADMIN_PAGE_BLUEPRINTS,
  scaffoldModuleTypes,
  buildAdminHeaderSection,
  adminHeaderDroppedTypes,
  adminMenuFor,
  findMenuFrameSection,
  planAdminPages,
  buildAdminPageSections,
  pickProjectFrame,
  pickProjectThemeId,
  planAdminMenuAdditions,
  pagesLinkedToSavedSection,
  bringAdminMenuUpToDate,
  findExistingAdminHeader,
} = require('../../lib/projectAdminScaffold');

/**
 * Scaffolding a tenant's admin back-end.
 *
 * The failures worth guarding here are all silent ones. A module type the
 * server does not know is coerced to "text" on every page load, so the page
 * quietly destroys itself. A page written with the wrong sections shape writes
 * an empty page and reports success. A re-run that overwrote instead of
 * skipping would eat hand-styling with nothing in the output to say so.
 */

/* ── module type registration ─────────────────────────────────────────────── */

test('every module type the scaffold emits is known to the server template', () => {
  const { normalizeModuleType } = require('../../lib/builder/template.js');
  for (const type of scaffoldModuleTypes()) {
    assert.equal(
      normalizeModuleType(type),
      type,
      `"${type}" is not registered in lib/builder/template.js — the server would coerce it to "text" on every page load. Run: npm run build:builder-template`
    );
  }
});

test('the blueprint set is the Marinoff six plus the event and booking managers, and only admin-login is public', () => {
  assert.deepEqual(
    ADMIN_PAGE_BLUEPRINTS.map((b) => b.slug),
    [
      'admin-login',
      'admin-dashboard',
      'admin-blog-manager',
      'admin-event-manager',
      'admin-contact-manager',
      'admin-booking-manager',
      'admin-settings',
      'admin-support',
    ]
  );
  const publicOnes = ADMIN_PAGE_BLUEPRINTS.filter((b) => !b.isPrivate).map((b) => b.slug);
  // admin-login is the front door — a signed-out visitor must be able to reach
  // it. Every other admin page is private. Making the login page private locks
  // the tenant out of their own site.
  assert.deepEqual(publicOnes, ['admin-login']);
});

test('the login form sends people to the dashboard, which the scaffold also builds', () => {
  const makeId = idFactory();
  const login = ADMIN_PAGE_BLUEPRINTS.find((b) => b.slug === 'admin-login');
  const [section] = login.buildBody(makeId);
  const form = section.modules.find((m) => m.type === 'admin-login');
  const target = form.settings.successRedirect.replace(/^\//, '');
  assert.ok(
    ADMIN_PAGE_BLUEPRINTS.some((b) => b.slug === target),
    `admin-login redirects to /${target}, which no blueprint creates — signing in would land on "Coming soon"`
  );
});

/* ── the Admin Header ─────────────────────────────────────────────────────── */

function idFactory() {
  let n = 0;
  return () => `id${++n}`;
}

const publicHeader = () => ({
  id: 'section-public-header',
  title: 'Menu Banner',
  layout: 'one-three-one',
  background: { mode: 'color', color: '#072a59' },
  modules: [
    { id: 'm-logo', type: 'image', column: 'left', settings: { url: 'logo.png' } },
    {
      id: 'm-nav',
      type: 'navigation',
      column: 'center',
      settings: { menuName: 'Main Menu', navItems: '[{"label":"Home","href":"home"}]', navBold: 'true' },
    },
    { id: 'm-signin', type: 'button', column: 'right', settings: { href: '/admin-login', label: 'Sign In' } },
  ],
});

test('the Admin Header keeps the site design and swaps in the admin menu', () => {
  const section = buildAdminHeaderSection(publicHeader(), { makeId: idFactory() });

  assert.equal(section.title, ADMIN_HEADER_SECTION_NAME);
  // The look is the project's own — not a generic header dropped on the tenant.
  assert.deepEqual(section.background, { mode: 'color', color: '#072a59' });
  assert.equal(section.layout, 'one-three-one');

  const nav = section.modules.find((m) => m.type === 'navigation');
  assert.equal(nav.settings.navBold, 'true', 'unrelated nav settings survive');
  assert.deepEqual(
    JSON.parse(nav.settings.navItems).map((item) => item.href),
    ADMIN_MENU_ITEMS.map((item) => item.href)
  );
});

test('the Admin Header keeps logo and menu and drops visitor CTAs', () => {
  const source = publicHeader();
  const section = buildAdminHeaderSection(source, { makeId: idFactory() });

  // Delray's header carries "Book a Court" and "Register"; Marinoff's carried a
  // language switcher and a social row. None of it belongs in the admin area,
  // and a Sign In button shown to someone already signed in is a dead end.
  assert.equal(section.modules.some((m) => m.type === 'button'), false);
  assert.ok(section.modules.some((m) => m.type === 'image'), 'the logo stays');
  assert.ok(section.modules.some((m) => m.type === 'navigation'), 'the menu stays');

  // What was left out is reportable BEFORE the write, not discoverable on the page.
  assert.deepEqual(adminHeaderDroppedTypes(source), ['button']);
});

test('the Admin Header carries no Logout link — the corner button is the way out', () => {
  // Two controls doing one job. BuilderPublicSitePage renders the fixed corner
  // button as "Logout" on every admin page (isAdminAreaPage), so a text link in
  // the header as well was redundant (operator, 2026-08-17).
  const section = buildAdminHeaderSection(publicHeader(), { makeId: idFactory() });
  assert.equal(
    section.modules.some((m) => /admin-logout/.test(String(m.text || ''))),
    false
  );
});

test('module ids are regenerated, so the copy never collides with the original', () => {
  const source = publicHeader();
  const section = buildAdminHeaderSection(source, { makeId: idFactory() });
  const sourceIds = new Set(source.modules.map((m) => m.id));
  for (const module of section.modules) {
    assert.equal(sourceIds.has(module.id), false, `module id ${module.id} was carried over`);
  }
});

test('a header with no navigation module yields no Admin Header rather than a broken one', () => {
  const headerless = { id: 's', title: 'Strip', modules: [{ id: 'm', type: 'text', text: 'hi' }] };
  assert.equal(buildAdminHeaderSection(headerless, { makeId: idFactory() }), null);
  assert.equal(buildAdminHeaderSection(null), null);
});

test('the admin menu never lists a page that does not exist', () => {
  // A tenant without the blog module gets no blog manager. Leaving it in the
  // menu would land them on "Coming soon" inside their own admin area — the
  // exact failure this scaffold exists to remove.
  const menu = adminMenuFor(['admin-dashboard', 'admin-contact-manager', 'admin-settings', 'admin-support']);
  assert.deepEqual(
    menu.map((item) => item.href),
    ['admin-dashboard', 'admin-contact-manager', 'admin-settings', 'admin-support']
  );
  assert.equal(menu.some((item) => item.href === 'admin-blog-manager'), false);

  const header = buildAdminHeaderSection(publicHeader(), { makeId: idFactory(), menuItems: menu });
  const nav = header.modules.find((m) => m.type === 'navigation');
  assert.equal(JSON.parse(nav.settings.navItems).length, 4);
});

/* ── picking the project's chrome ─────────────────────────────────────────── */

test('the menu-bearing frame section is found by content, not by name', () => {
  // Marinoff calls it "Header"; Delray splits chrome into "1 - Contact Strip"
  // and "2 - Menu Banner". Matching on names would work for one and not the
  // other, and would fail silently on the third tenant.
  const frame = [
    { id: 'f1', canonical: true, savedSectionId: 'ss-strip' },
    { id: 'f2', canonical: true, savedSectionId: 'ss-menu' },
    { id: 'f3', canonical: true, savedSectionId: 'ss-footer' },
  ];
  const saved = [
    { id: 'ss-strip', name: '1 - Contact Strip', section: { modules: [{ type: 'text' }] } },
    { id: 'ss-menu', name: '2 - Menu Banner', section: { modules: [{ type: 'navigation' }] } },
    { id: 'ss-footer', name: '3 - Footer', section: { modules: [{ type: 'text' }] } },
  ];
  assert.equal(findMenuFrameSection(frame, saved).savedSectionId, 'ss-menu');
  assert.equal(findMenuFrameSection(frame, []), null);
});

test('the chosen page template is the one the project actually uses', () => {
  const templates = [
    { id: '43', name: 'Newsletter', layoutSections: [{ id: 'a', title: 'body' }] },
    {
      id: '47',
      name: 'Website Main',
      layoutSections: [
        { id: 'h', canonical: true, savedSectionId: 'ss-menu' },
        { id: 'b', title: 'PLACEHOLDER' },
        { id: 'f', canonical: true, savedSectionId: 'ss-footer' },
      ],
    },
  ];
  const pages = [{ pageTemplateId: '47' }, { pageTemplateId: '47' }, { pageTemplateId: '43' }];
  const picked = pickProjectFrame({ pageTemplates: templates, existingPages: pages });
  assert.equal(picked.pageTemplateId, '47');
  assert.equal(picked.frameSections.length, 3);

  // A project whose templates carry no frame reports empty rather than
  // pretending the newsletter template is the site chrome.
  assert.deepEqual(
    pickProjectFrame({ pageTemplates: [templates[0]], existingPages: pages }).frameSections,
    []
  );
});

test('the theme is the one most of the project pages already use', () => {
  const pages = [{ themeId: 'a' }, { themeId: 'b' }, { themeId: 'b' }, { themeId: '' }];
  assert.equal(pickProjectThemeId(pages), 'b');
  assert.equal(pickProjectThemeId([]), '');
});

/* ── planning ─────────────────────────────────────────────────────────────── */

test('a page that already exists is skipped with a reason, never overwritten', () => {
  const { create, skip } = planAdminPages({
    existingPages: [{ slug: 'admin-login' }, { slug: 'home' }],
    enabledModules: { crm: true, blog: true },
  });
  assert.equal(create.some((b) => b.slug === 'admin-login'), false);
  assert.equal(
    skip.find((s) => s.slug === 'admin-login').reason,
    'page already exists'
  );
});

test('re-running after a full scaffold creates nothing', () => {
  const all = ADMIN_PAGE_BLUEPRINTS.map((b) => ({ slug: b.slug }));
  const { create } = planAdminPages({ existingPages: all, enabledModules: { crm: true, blog: true } });
  assert.deepEqual(create, []);
});

test('a project without the blog module gets no blog manager', () => {
  const { create, skip } = planAdminPages({ existingPages: [], enabledModules: { crm: true } });
  assert.equal(create.some((b) => b.slug === 'admin-blog-manager'), false);
  assert.match(
    skip.find((s) => s.slug === 'admin-blog-manager').reason,
    /blog module not enabled/
  );
  assert.equal(create.some((b) => b.slug === 'admin-contact-manager'), true);
});

test('--only narrows the set and says so', () => {
  const { create, skip } = planAdminPages({
    existingPages: [],
    enabledModules: { crm: true, blog: true },
    only: ['admin-login'],
  });
  assert.deepEqual(create.map((b) => b.slug), ['admin-login']);
  assert.equal(skip.find((s) => s.slug === 'admin-settings').reason, 'not requested');
});

/* ── assembling a page ────────────────────────────────────────────────────── */

const frameSections = [
  { id: 'f-menu', title: 'Menu Banner', canonical: true, savedSectionId: 'ss-menu' },
  { id: 'f-body', title: 'PLACEHOLDER SECTION', modules: [] },
  { id: 'f-foot', title: 'Footer', canonical: true, savedSectionId: 'ss-footer' },
];
const savedSections = [
  { id: 'ss-menu', name: 'Menu Banner', section: { id: 's', title: 'Menu Banner', modules: [{ id: 'm', type: 'navigation', settings: {} }] } },
  { id: 'ss-admin', name: ADMIN_HEADER_SECTION_NAME, section: { id: 's2', title: 'Admin Header', modules: [{ id: 'm2', type: 'navigation', settings: {} }] } },
  { id: 'ss-footer', name: 'Footer', section: { id: 's3', title: 'Footer', modules: [{ id: 'm3', type: 'text', text: 'foot' }] } },
];

test('a private page wears the Admin Header; the rest of the chrome is untouched', () => {
  const blueprint = ADMIN_PAGE_BLUEPRINTS.find((b) => b.slug === 'admin-settings');
  const sections = buildAdminPageSections({
    blueprint,
    frameSections,
    savedSections,
    adminHeaderSectionId: 'ss-admin',
    menuFrameSectionId: 'ss-menu',
    makeId: idFactory(),
  });

  const frameIds = sections.filter((s) => s.canonical).map((s) => s.savedSectionId);
  assert.deepEqual(frameIds, ['ss-admin', 'ss-footer']);
  assert.ok(
    sections.some((s) => (s.modules || []).some((m) => m.type === 'admin-site-settings')),
    'the page body must survive the frame being applied'
  );
});

test('the login page keeps the public header — it is seen signed out', () => {
  const blueprint = ADMIN_PAGE_BLUEPRINTS.find((b) => b.slug === 'admin-login');
  const sections = buildAdminPageSections({
    blueprint,
    frameSections,
    savedSections,
    adminHeaderSectionId: 'ss-admin',
    menuFrameSectionId: 'ss-menu',
    makeId: idFactory(),
  });
  assert.deepEqual(
    sections.filter((s) => s.canonical).map((s) => s.savedSectionId),
    ['ss-menu', 'ss-footer']
  );
});

test('the body sits between the header and the footer, not after both', () => {
  const blueprint = ADMIN_PAGE_BLUEPRINTS.find((b) => b.slug === 'admin-dashboard');
  const sections = buildAdminPageSections({
    blueprint,
    frameSections,
    savedSections,
    adminHeaderSectionId: 'ss-admin',
    menuFrameSectionId: 'ss-menu',
    makeId: idFactory(),
  });
  const bodyIndex = sections.findIndex((s) => (s.modules || []).some((m) => m.type === 'admin-team-users'));
  const footerIndex = sections.findIndex((s) => s.savedSectionId === 'ss-footer');
  assert.ok(bodyIndex > 0, 'header comes first');
  assert.ok(bodyIndex < footerIndex, 'footer comes last');
});

test('a project with no frame still gets its page body, not an empty page', () => {
  const blueprint = ADMIN_PAGE_BLUEPRINTS.find((b) => b.slug === 'admin-support');
  const sections = buildAdminPageSections({
    blueprint,
    frameSections: [],
    savedSections: [],
    makeId: idFactory(),
  });
  assert.ok(sections.length >= 1);
  assert.ok(sections.some((s) => (s.modules || []).some((m) => m.type === 'admin-support-form')));
});

/* ── bringing an existing admin area up to date ───────────────────────────── */

const oldMenu = (items) => ({
  id: 'ss-admin',
  title: 'Admin Header',
  background: { mode: 'color', color: '#072a59' },
  modules: [
    { id: 'm-logo', type: 'image', settings: { url: 'logo.png' } },
    {
      id: 'm-nav',
      type: 'navigation',
      settings: { menuName: 'Admin Menu', navBold: 'true', navItems: JSON.stringify(items) },
    },
  ],
});
const marinoffItems = () => [
  { id: 'a', label: 'Dashboard', href: 'admin-dashboard' },
  { id: 'b', label: 'Blog Manager', href: 'admin-blog-manager' },
  { id: 'c', label: 'Contact Manager', href: 'admin-contact-manager' },
  { id: 'd', label: 'Settings', href: 'admin-settings' },
  { id: 'e', label: 'Support', href: 'admin-support' },
];
const itemsOf = (section) => JSON.parse(section.modules.find((m) => m.type === 'navigation').settings.navItems);
const ALL_WANTED = ['admin-dashboard', 'admin-blog-manager', 'admin-contact-manager', 'admin-booking-manager', 'admin-settings', 'admin-support'];

test('a menu from before the Booking Manager gets it, in its place, and nothing else moves', () => {
  const plan = planAdminMenuAdditions({ section: oldMenu(marinoffItems()), wantedSlugs: ALL_WANTED });
  assert.equal(plan.status, 'ok');
  assert.deepEqual(plan.additions.map((a) => a.label), ['Booking Manager']);
  const next = itemsOf(plan.nextSection);
  assert.deepEqual(
    next.map((i) => i.href),
    ['admin-dashboard', 'admin-blog-manager', 'admin-contact-manager', 'admin-booking-manager', 'admin-settings', 'admin-support']
  );
  // every original item is byte-for-byte what it was
  for (const original of marinoffItems()) {
    assert.deepEqual(next.find((i) => i.id === original.id), original);
  }
  // and the rest of the section is untouched
  assert.deepEqual(plan.nextSection.background, { mode: 'color', color: '#072a59' });
  assert.equal(plan.nextSection.modules[1].settings.navBold, 'true');
  assert.deepEqual(plan.nextSection.modules[0], oldMenu([]).modules[0]);
});

test('hand edits to the menu survive: renamed label, extra item, custom order', () => {
  const edited = [
    { id: 'x', label: 'Home Base', href: 'admin-dashboard' },
    { id: 'y', label: 'Press Kit', href: 'press-kit' },
    { id: 'c', label: 'People', href: '/admin-contact-manager' },
    { id: 'e', label: 'Support', href: 'admin-support' },
  ];
  const plan = planAdminMenuAdditions({ section: oldMenu(edited), wantedSlugs: ['admin-dashboard', 'admin-contact-manager', 'admin-booking-manager', 'admin-support'] });
  const next = itemsOf(plan.nextSection);
  assert.deepEqual(next.map((i) => i.label), ['Home Base', 'Press Kit', 'People', 'Booking Manager', 'Support']);
  // the slash style the menu already uses is kept
  assert.equal(next.find((i) => i.label === 'Booking Manager').href, '/admin-booking-manager');
  // a renamed item is not added a second time
  assert.equal(next.filter((i) => /contact-manager/.test(i.href)).length, 1);
});

test('a second run finds nothing to add', () => {
  const first = planAdminMenuAdditions({ section: oldMenu(marinoffItems()), wantedSlugs: ALL_WANTED });
  const second = planAdminMenuAdditions({ section: first.nextSection, wantedSlugs: ALL_WANTED });
  assert.equal(second.status, 'ok');
  assert.deepEqual(second.additions, []);
  assert.equal(second.nextSection, null);
});

test('only pages in scope get a link: no event page, no event link', () => {
  const plan = planAdminMenuAdditions({ section: oldMenu(marinoffItems()), wantedSlugs: ['admin-dashboard', 'admin-booking-manager'] });
  assert.equal(itemsOf(plan.nextSection).some((i) => i.href === 'admin-event-manager'), false);
});

test('a header with no recognisable admin menu is COULD NOT CHECK, not up to date', () => {
  const publicMenu = { id: 's', modules: [{ id: 'n', type: 'navigation', settings: { navItems: '[{"label":"Home","href":"home"}]' } }] };
  assert.equal(planAdminMenuAdditions({ section: publicMenu, wantedSlugs: ALL_WANTED }).status, 'could-not-check');
  const broken = { id: 's', modules: [{ id: 'n', type: 'navigation', settings: { navItems: '{not json' } }] };
  assert.equal(planAdminMenuAdditions({ section: broken, wantedSlugs: ALL_WANTED }).status, 'could-not-check');
  assert.equal(planAdminMenuAdditions({ section: { id: 's', modules: [] }, wantedSlugs: ALL_WANTED }).status, 'could-not-check');
});

test('the pages that wear a master are named, from either section shape', () => {
  const pages = [
    { id: 1, slug: 'admin-dashboard', name: 'D', layoutSections: [{ savedSectionId: 'ss-admin' }] },
    { id: 2, slug: 'admin-support', name: 'S', layoutSections: { sections: [{ savedSectionId: 'ss-admin' }] } },
    { id: 3, slug: 'home', name: 'Home', layoutSections: [{ savedSectionId: 'ss-menu' }] },
  ];
  assert.deepEqual(pagesLinkedToSavedSection(pages, 'ss-admin').map((p) => p.slug), ['admin-dashboard', 'admin-support']);
});

function menuFixture({ crmPageExists = true } = {}) {
  const header = { id: 'ss-admin', name: ADMIN_HEADER_SECTION_NAME, isPrivate: true, section: oldMenu(marinoffItems()) };
  const pages = [
    ...['admin-dashboard', 'admin-blog-manager', 'admin-contact-manager', 'admin-settings', 'admin-support', 'admin-login'].map((slug, i) => ({
      id: i + 1,
      slug,
      name: slug,
      layoutSections: [{ savedSectionId: 'ss-admin', canonical: true }],
    })),
    ...(crmPageExists ? [{ id: 99, slug: 'admin-booking-manager', name: 'B', layoutSections: [{ savedSectionId: 'ss-admin', canonical: true }] }] : []),
  ];
  return { header, pages };
}

test('dry run reports the link and the pages, and writes nothing', async () => {
  const { header, pages } = menuFixture();
  const calls = [];
  const deps = { updateSavedSection: async () => calls.push('update'), propagateCanonicalSection: async () => calls.push('push'), getSavedSection: async () => calls.push('read') };
  const result = await bringAdminMenuUpToDate({
    report: {}, existingPages: pages, savedSections: [header], create: [], only: null, dryRun: true, scope: {}, deps,
  });
  assert.equal(result.status, 'would-add');
  assert.deepEqual(result.additions.map((a) => a.label), ['Booking Manager']);
  assert.equal(result.affectedPages.length, pages.length);
  assert.deepEqual(result.menuBefore.map((i) => i.href), marinoffItems().map((i) => i.href));
  assert.deepEqual(calls, [], 'a dry run must not save, push or read');
});

test('a missing Admin Header is COULD NOT CHECK', async () => {
  const { pages } = menuFixture();
  const result = await bringAdminMenuUpToDate({
    report: {}, existingPages: pages, savedSections: [], create: [], only: null, dryRun: true, scope: {}, deps: {},
  });
  assert.equal(result.status, 'could-not-check');
  assert.match(result.reason, /Admin Header/);
});

test('a project with the CRM off (no booking page) gets no Booking Manager link', async () => {
  const { header, pages } = menuFixture({ crmPageExists: false });
  const result = await bringAdminMenuUpToDate({
    report: {}, existingPages: pages, savedSections: [header], create: [], only: null, dryRun: true, scope: {}, deps: {},
  });
  assert.equal(result.status, 'up-to-date');
});

test('a booking page created in this same run gets its link too', async () => {
  const { header, pages } = menuFixture({ crmPageExists: false });
  const create = ADMIN_PAGE_BLUEPRINTS.filter((b) => b.slug === 'admin-booking-manager');
  const result = await bringAdminMenuUpToDate({
    report: {}, existingPages: pages, savedSections: [header], create, only: null, dryRun: true, scope: {}, deps: {},
  });
  assert.deepEqual(result.additions.map((a) => a.href), ['admin-booking-manager']);
});

test('--only limits the links as well as the pages', async () => {
  const { header, pages } = menuFixture();
  const result = await bringAdminMenuUpToDate({
    report: {}, existingPages: pages, savedSections: [header], create: [], only: ['admin-support'], dryRun: true, scope: {}, deps: {},
  });
  assert.equal(result.status, 'up-to-date');
});

function applyDeps({ store, propagateOk = true, lose = false }) {
  const log = [];
  return {
    log,
    deps: {
      updateSavedSection: async (id, input) => {
        log.push(['update', input.name, input.isPrivate]);
        if (!lose) store.section = input.section;
        return { ok: true, status: 200, data: { id, name: input.name, section: input.section } };
      },
      propagateCanonicalSection: async (id, section, scope, opts) => {
        log.push(['push', id, Boolean(opts.previousSection)]);
        return propagateOk ? { ok: true, failed: 0, updated: 7, skipped: [] } : { ok: false, failed: 2 };
      },
      getSavedSection: async () => ({ ok: true, status: 200, data: { section: store.section } }),
    },
  };
}

test('--apply saves with the name kept, pushes with the before, reads back, reports added', async () => {
  const { header, pages } = menuFixture();
  const store = { section: header.section };
  const { deps, log } = applyDeps({ store });
  const result = await bringAdminMenuUpToDate({
    report: {}, existingPages: pages, savedSections: [header], create: [], only: null, dryRun: false, scope: {}, deps,
  });
  assert.equal(result.status, 'added');
  assert.equal(result.applied, true);
  // the store writes an omitted name as blank, so the name must be passed back
  assert.deepEqual(log[0], ['update', ADMIN_HEADER_SECTION_NAME, true]);
  assert.deepEqual(log[1], ['push', 'ss-admin', true]);
  // page 99 is known, so the new link is written by reference (landmine 19)
  assert.equal(itemsOf(store.section).some((i) => i.href === 'page:99|/admin-booking-manager'), true);
});

test('a save that did not land is a failure, not a success line', async () => {
  const { header, pages } = menuFixture();
  const { deps } = applyDeps({ store: { section: header.section }, lose: true });
  await assert.rejects(
    bringAdminMenuUpToDate({ report: {}, existingPages: pages, savedSections: [header], create: [], only: null, dryRun: false, scope: {}, deps }),
    /read-back is missing: Booking Manager/
  );
});

test('a push that failed on some pages is a failure', async () => {
  const { header, pages } = menuFixture();
  const { deps } = applyDeps({ store: { section: header.section }, propagateOk: false });
  await assert.rejects(
    bringAdminMenuUpToDate({ report: {}, existingPages: pages, savedSections: [header], create: [], only: null, dryRun: false, scope: {}, deps }),
    /did not finish \(2 failed\)/
  );
});

/* ── a header with another name, pages made in this run, first-item placement ── */

function delrayFixture(name = '2c - Admin Header') {
  const header = { id: 'ss-delray', name, isPrivate: true, section: oldMenu(marinoffItems()) };
  const pages = ['admin-dashboard', 'admin-blog-manager', 'admin-contact-manager', 'admin-settings', 'admin-support'].map((slug, i) => ({
    id: i + 1,
    slug,
    name: slug,
    layoutSections: [{ savedSectionId: 'ss-delray' }],
  }));
  return { header, pages };
}

test('an Admin Header with another name is found by what the admin pages wear', () => {
  const { header, pages } = delrayFixture();
  const found = findExistingAdminHeader([header], pages);
  assert.equal(found.header?.id, 'ss-delray');
  assert.equal(found.how, 'worn');
});

test('the menu step updates a header named something else, instead of reporting nothing to do', async () => {
  const { header, pages } = delrayFixture();
  const create = ADMIN_PAGE_BLUEPRINTS.filter((b) => b.slug === 'admin-booking-manager');
  const result = await bringAdminMenuUpToDate({
    report: { adminHeader: { id: 'ss-delray', created: false } },
    existingPages: pages, savedSections: [header], create, only: null, dryRun: true, scope: {}, deps: {},
    adminHeaderSectionId: 'ss-delray',
  });
  assert.equal(result.status, 'would-add');
  assert.equal(result.savedSectionId, 'ss-delray');
  assert.deepEqual(result.additions.map((a) => a.href), ['admin-booking-manager']);
});

test('existing admin pages wearing a menu the tool cannot read are COULD NOT CHECK, naming it', async () => {
  const header = {
    id: 'ss-odd', name: 'Site Menu', section: { modules: [{ id: 'n', type: 'navigation', settings: { navItems: JSON.stringify([{ id: 'x', label: 'Home', href: 'home' }]) } }] },
  };
  const { pages } = delrayFixture();
  const odd = pages.map((p) => ({ ...p, layoutSections: [{ savedSectionId: 'ss-odd' }] }));
  const result = await bringAdminMenuUpToDate({
    report: {}, existingPages: odd, savedSections: [header], create: [], only: null, dryRun: true, scope: {}, deps: {},
  });
  assert.equal(result.status, 'could-not-check');
  assert.match(result.reason, /Site Menu/);
});

test('a header built in this run is not "nothing to do" when admin pages already existed', async () => {
  const { pages } = delrayFixture();
  const result = await bringAdminMenuUpToDate({
    report: { adminHeader: { id: 'new', created: true } },
    existingPages: pages, savedSections: [], create: [], only: null, dryRun: true, scope: {}, deps: {},
  });
  assert.equal(result.status, 'could-not-check');
});

test('a page created in this run that wears the header is listed as rewritten too', async () => {
  const { header, pages } = delrayFixture();
  const create = ADMIN_PAGE_BLUEPRINTS.filter((b) => b.slug === 'admin-booking-manager');
  const result = await bringAdminMenuUpToDate({
    report: { adminHeader: { created: false } },
    existingPages: pages, savedSections: [header], create, only: null, dryRun: true, scope: {}, deps: {},
    adminHeaderSectionId: 'ss-delray',
  });
  const mine = result.affectedPages.find((p) => p.slug === 'admin-booking-manager');
  assert.ok(mine && mine.createdThisRun === true);
});

test('pages the push skipped are named in the result', async () => {
  const { header, pages } = delrayFixture();
  const store = { section: header.section };
  const { deps } = applyDeps({ store });
  deps.propagateCanonicalSection = async () => ({ ok: true, failed: 0, updated: 4, skipped: [{ pageId: 3, name: 'Hand edited' }] });
  const result = await bringAdminMenuUpToDate({
    report: { adminHeader: { created: false } },
    existingPages: pages, savedSections: [header], create: ADMIN_PAGE_BLUEPRINTS.filter((b) => b.slug === 'admin-booking-manager'),
    only: null, dryRun: false, scope: {}, deps,
  });
  assert.deepEqual(result.propagation.skippedPages, [{ id: 3, name: 'Hand edited' }]);
});

test('a missing first menu item (Dashboard) goes first, not last', () => {
  const items = marinoffItems().slice(1);
  const plan = planAdminMenuAdditions({ section: oldMenu(items), wantedSlugs: ['admin-dashboard', ...items.map((i) => i.href)] });
  assert.equal(itemsOf(plan.nextSection)[0].href, 'admin-dashboard');
});

/* ── links the Builder's picker wrote (page:<id>|/slug), round 2 ─────────────── */

const pickerItem = (id, label, pageId, slug) => ({ id, label, href: `page:${pageId}|/${slug}` });
const PAGES_BY_ID = [
  { id: 1185, slug: 'admin-dashboard' },
  { id: 1500, slug: 'admin-blog-manager' },
  { id: 1644, slug: 'admin-booking-manager' },
  { id: 1702, slug: 'admin-contact-manager' },
  { id: 1700, slug: 'admin-settings' },
  { id: 1701, slug: 'admin-support' },
];

test('a picker link to the booking page counts as already there — no second Booking Manager', () => {
  const items = [...marinoffItems().slice(0, 3), pickerItem('p', 'Bookings', 1644, 'admin-booking-manager'), ...marinoffItems().slice(3)];
  const plan = planAdminMenuAdditions({ section: oldMenu(items), wantedSlugs: ALL_WANTED, pages: PAGES_BY_ID });
  assert.deepEqual(plan.additions, []);
});

test('a picker link to the dashboard is not added again as a plain Dashboard', () => {
  const items = [pickerItem('p', 'Home Base', 1185, 'admin-dashboard'), ...marinoffItems().slice(1)];
  const plan = planAdminMenuAdditions({ section: oldMenu(items), wantedSlugs: ALL_WANTED, pages: PAGES_BY_ID });
  assert.deepEqual(plan.additions.map((a) => a.href), ['admin-booking-manager']);
  assert.equal(itemsOf(plan.nextSection).filter((i) => /1185|admin-dashboard/.test(i.href)).length, 1);
});

test('a menu built entirely in the picker is a recognised admin menu, not COULD NOT CHECK', () => {
  const items = [
    pickerItem('a', 'Dashboard', 1185, 'admin-dashboard'),
    pickerItem('b', 'Blog', 1500, 'admin-blog-manager'),
    pickerItem('c', 'Contacts', 1702, 'admin-contact-manager'),
    pickerItem('d', 'Settings', 1700, 'admin-settings'),
    pickerItem('e', 'Support', 1701, 'admin-support'),
  ];
  const plan = planAdminMenuAdditions({ section: oldMenu(items), wantedSlugs: ALL_WANTED, pages: PAGES_BY_ID });
  assert.equal(plan.status, 'ok');
  assert.deepEqual(plan.additions.map((a) => a.href), ['admin-booking-manager']);
});

test('a renamed page is still the same page: the id decides, not the saved address', () => {
  const items = [{ id: 'p', label: 'Bookings', href: 'page:1644|/old-bookings-address' }, ...marinoffItems()];
  const plan = planAdminMenuAdditions({ section: oldMenu(items), wantedSlugs: ['admin-booking-manager'], pages: PAGES_BY_ID });
  assert.deepEqual(plan.additions, []);
});

test('a trailing slash is the same address', () => {
  const items = marinoffItems().map((i) => ({ ...i, href: `/${i.href}/` }));
  const plan = planAdminMenuAdditions({ section: oldMenu(items), wantedSlugs: ALL_WANTED });
  assert.deepEqual(plan.additions.map((a) => a.href), ['admin-booking-manager']);
});

test('a new link is written by reference when the page id is known, and by address when it is not', () => {
  const withIds = planAdminMenuAdditions({ section: oldMenu(marinoffItems()), wantedSlugs: ALL_WANTED, pages: PAGES_BY_ID });
  assert.equal(itemsOf(withIds.nextSection).find((i) => i.label === 'Booking Manager').href, 'page:1644|/admin-booking-manager');
  const without = planAdminMenuAdditions({ section: oldMenu(marinoffItems()), wantedSlugs: ALL_WANTED });
  assert.equal(itemsOf(without.nextSection).find((i) => i.label === 'Booking Manager').href, 'admin-booking-manager');
});

/* ── which header: what the pages wear beats the name ────────────────────────── */

const siteHeaderFixture = () => ({
  id: 'ss-public', name: 'Site Header',
  section: { modules: [{ id: 'n', type: 'navigation', settings: { navItems: JSON.stringify([{ id: 'x', label: 'Home', href: 'home' }]) } }] },
});

test('a section named Admin Header that the old pages do not wear is COULD NOT CHECK, naming both', () => {
  const { header, pages } = delrayFixture();
  const unused = { id: 'ss-unused', name: ADMIN_HEADER_SECTION_NAME, section: oldMenu(marinoffItems()) };
  const found = findExistingAdminHeader([unused, header], pages);
  assert.equal(found.header, null);
  assert.match(found.conflict, /ss-unused/);
  assert.match(found.conflict, /ss-delray/);
});

test('the second run after a first that built a header only for new pages is not "up to date"', async () => {
  const old = siteHeaderFixture();
  const named = { id: 'ss-new', name: ADMIN_HEADER_SECTION_NAME, section: oldMenu(marinoffItems()) };
  const { pages } = delrayFixture();
  const olderPages = pages.map((p) => ({ ...p, layoutSections: [{ savedSectionId: 'ss-public' }] }));
  const newer = { id: 50, slug: 'admin-booking-manager', name: 'B', layoutSections: [{ savedSectionId: 'ss-new' }] };
  const result = await bringAdminMenuUpToDate({
    report: {}, existingPages: [...olderPages, newer], savedSections: [old, named], create: [], only: null, dryRun: true, scope: {}, deps: {},
  });
  assert.equal(result.status, 'could-not-check');
  assert.match(result.reason, /Site Header/);
});

test('with no admin pages yet, the section named Admin Header is the one to use', () => {
  const named = { id: 'ss-new', name: ADMIN_HEADER_SECTION_NAME, section: oldMenu(marinoffItems()) };
  const found = findExistingAdminHeader([named], []);
  assert.equal(found.header?.id, 'ss-new');
  assert.equal(found.how, 'named');
});

/* ── a failure after the save still hands back what the undo record needs ────── */

test('a read-back failure carries the before-menu and pages so the record can still be written', async () => {
  const { header, pages } = menuFixture();
  const { deps } = applyDeps({ store: { section: header.section }, lose: true });
  await assert.rejects(
    bringAdminMenuUpToDate({ report: {}, existingPages: pages, savedSections: [header], create: [], only: null, dryRun: false, scope: {}, deps }),
    (error) => {
      assert.equal(error.menuRecord.savedSectionId, 'ss-admin');
      assert.deepEqual(error.menuRecord.menuBefore.map((i) => i.href), marinoffItems().map((i) => i.href));
      assert.equal(error.menuRecord.affectedPages.length, pages.length);
      return true;
    }
  );
});
