'use strict';

/**
 * Scaffold a tenant's admin back-end — the admin-* Builder pages a project
 * admin signs in to.
 *
 * A tenant "admin back-end" is not a separate app. It is a handful of ordinary
 * Builder pages whose slug starts with `admin-`, built out of the admin-*
 * modules, wearing the tenant's own header and footer. Marinoff has had six of
 * them hand-built since July; Delray had a working login table, a live domain
 * and zero pages, so /admin-login rendered the public site's "Coming soon".
 *
 * This module builds that page set for ANY project from the project's own
 * chrome. It is deliberately split into pure planning/shaping functions and one
 * thin IO wrapper, because the intended end state is that creating the FIRST
 * admin user for a project scaffolds the area automatically. When that lands,
 * routes/projectAdmin.js calls scaffoldProjectAdminArea() and nothing else here
 * changes.
 *
 * WHAT IT REPLICATES (the Marinoff model, mapped from production 2026-08-16):
 *
 *   admin-login          public   the front door — an admin-login module
 *   admin-dashboard      private  team users + contacts at a glance
 *   admin-blog-manager   private  create posts, manage posts and categories
 *   admin-contact-manager private CRM contacts table
 *   admin-settings       private  admin-site-settings (contact alert email)
 *   admin-support        private  admin-support-form back to the platform
 *
 * Private pages wear an "Admin Header" — a copy of the project's own
 * menu-bearing header section with the public menu swapped for the admin menu.
 * admin-login wears the ordinary public header, because a signed-out visitor is
 * the only person who ever sees it.
 *
 * Signing out is NOT in the header. BuilderPublicSitePage renders the corner
 * button as "Logout" on every admin page, so a header link as well would be two
 * controls doing one job.
 *
 * TWO THINGS THIS DOES NOT DO, ON PURPOSE:
 *
 * 1. It never edits an existing page. Every blueprint whose slug already exists
 *    is skipped and reported, so a re-run cannot overwrite hand-styling. That
 *    is also what makes it safe to call from an event that may fire twice.
 * 2. It never saves a saved-section master EXCEPT to append menu links to an
 *    existing Admin Header (bringUpToDate below). Creating pages creates canonical
 *    section INSTANCES pointing at existing masters and rewrites nothing. The one
 *    master save is add-only (a missing menu item is appended, nothing is removed,
 *    renamed, reordered or restyled), is listed in the dry run with every page it
 *    will rewrite, and is read back afterwards. Saving a master rewrites every page
 *    linked to it — that is what lost the Marinoff menu on 2026-07-21.
 */

const { randomUUID } = require('crypto');

const { listPages, createPage } = require('./builderPagesStore');
const { listSavedSections, createSavedSection } = require('./builderSavedSectionsStore');
const { listPageTemplates } = require('./builderPageTemplatesStore');
const { applyTemplateFrame } = require('./builder/template-frame');
const { parsePageLink, makePageLink } = require('./builder-client/page-link');

/** The admin menu, in the order Marinoff runs it. */
const ADMIN_MENU_ITEMS = Object.freeze([
  Object.freeze({ label: 'Dashboard', href: 'admin-dashboard' }),
  Object.freeze({ label: 'Blog Manager', href: 'admin-blog-manager' }),
  Object.freeze({ label: 'Event Manager', href: 'admin-event-manager' }),
  Object.freeze({ label: 'Contact Manager', href: 'admin-contact-manager' }),
  Object.freeze({ label: 'Booking Manager', href: 'admin-booking-manager' }),
  Object.freeze({ label: 'Settings', href: 'admin-settings' }),
  Object.freeze({ label: 'Support', href: 'admin-support' }),
]);

const ADMIN_HEADER_SECTION_NAME = 'Admin Header';

/**
 * The admin menu, limited to pages that will actually exist.
 *
 * A project without the blog module gets no blog manager. A menu item pointing
 * at a page nobody created lands the tenant on "Coming soon" inside their own
 * admin area — the exact failure this whole scaffold exists to remove.
 */
function adminMenuFor(availableSlugs) {
  const available = availableSlugs instanceof Set
    ? availableSlugs
    : new Set((availableSlugs || []).map((slug) => String(slug || '').trim().toLowerCase()));
  return ADMIN_MENU_ITEMS.filter((item) => available.has(item.href));
}


function defaultMakeId() {
  return randomUUID();
}

function safeText(value) {
  return String(value ?? '').trim();
}

/**
 * Unwrap a store envelope.
 *
 * Every store here returns { ok, status, data } and never the row itself, so
 * reading `.status` off the result gives 200 rather than anything meaningful.
 * Failing loudly at the boundary is the whole point (CLAUDE.md landmine 12).
 */
function must(result, what) {
  if (!result || result.ok !== true) {
    const message = safeText(result?.error) || 'unknown error';
    throw new Error(`${what} failed: ${message}`);
  }
  return result.data;
}

/* ------------------------------------------------------------------ shaping */

/** A section is frame when it is a live link to a saved section. */
function isFrameSection(section) {
  return Boolean(section && section.canonical === true && section.savedSectionId);
}

/** Does this saved-section master carry the site menu? */
function hasNavigationModule(savedSection) {
  const modules = savedSection?.section?.modules;
  if (!Array.isArray(modules)) return false;
  return modules.some((module) => module?.type === 'navigation');
}

/**
 * The frame section that carries the project's menu.
 *
 * Marinoff keeps one header section; Delray splits its chrome into a contact
 * strip and a menu banner. Picking by "contains a navigation module" works for
 * both without either project having to be special-cased.
 */
function findMenuFrameSection(frameSections, savedSections) {
  const byId = new Map((savedSections || []).map((s) => [String(s.id), s]));
  return (frameSections || []).find(
    (section) => isFrameSection(section) && hasNavigationModule(byId.get(String(section.savedSectionId)))
  ) || null;
}

/**
 * Module types the admin header keeps from the public header.
 *
 * Everything else is a call to action aimed at a visitor — "Book a Court",
 * "Register", a social row, a language switcher. Carrying those into the admin
 * area is clutter at best and a dead end at worst (a Sign In button shown to
 * someone already signed in). Marinoff's hand-built Admin Header kept exactly
 * the logo and the menu, which is the rule generalised here.
 *
 * Nothing is lost by dropping them: the Admin Header is a new saved section of
 * the tenant's own, editable in the Builder like any other.
 */
const ADMIN_HEADER_KEEP_TYPES = Object.freeze(['image', 'navigation']);

/**
 * Build the "Admin Header" master from the project's own menu-bearing header.
 *
 * Pure. Keeps the source section's design — background, layout, spacing, logo —
 * and changes two things: the navigation module lists the admin pages, and the
 * visitor-facing calls to action are dropped.
 *
 * Returns null when the project has no menu-bearing header, which is a real
 * situation, not an error — the caller reports it and the admin pages wear the
 * ordinary public chrome instead.
 *
 * Use adminHeaderDroppedTypes() to tell the operator what was left out, rather
 * than letting them discover it on the page.
 */
function buildAdminHeaderSection(sourceSection, options = {}) {
  if (!sourceSection || typeof sourceSection !== 'object') return null;
  const makeId = options.makeId || defaultMakeId;
  const menuItems = options.menuItems || ADMIN_MENU_ITEMS;

  const modules = Array.isArray(sourceSection.modules) ? sourceSection.modules : [];
  let sawNavigation = false;

  const nextModules = [];
  for (const module of modules) {
    if (module?.type === 'navigation') {
      sawNavigation = true;
      nextModules.push({
        ...module,
        id: `module-${makeId()}`,
        name: 'Admin Menu',
        settings: {
          ...(module.settings || {}),
          menuName: 'Admin Menu',
          navItems: JSON.stringify(
            menuItems.map((item, index) => ({
              id: `nav-admin-${index + 1}-${item.href}`,
              label: item.label,
              href: item.href,
            }))
          ),
        },
      });
      continue;
    }

    if (!ADMIN_HEADER_KEEP_TYPES.includes(module?.type)) continue;

    nextModules.push({ ...module, id: `module-${makeId()}` });
  }

  if (!sawNavigation) return null;

  // No Logout link in the header. Signing out is the corner button, which
  // BuilderPublicSitePage renders as "Logout" on every admin page — a text link
  // here as well was two ways to do one thing, and the operator asked for the
  // duplicate to go (2026-08-17).
  return {
    ...sourceSection,
    id: `section-${makeId()}`,
    title: ADMIN_HEADER_SECTION_NAME,
    modules: nextModules,
  };
}

/**
 * Which of the public header's modules the Admin Header leaves behind.
 *
 * Reported before anything is written. A header that quietly lost the tenant's
 * phone number would be found by the tenant, not by us.
 */
function adminHeaderDroppedTypes(sourceSection) {
  const modules = Array.isArray(sourceSection?.modules) ? sourceSection.modules : [];
  return modules
    .filter((module) => module?.type !== 'navigation' && !ADMIN_HEADER_KEEP_TYPES.includes(module?.type))
    .map((module) => safeText(module?.type) || 'unknown');
}

/* --------------------------------------------------------------- blueprints */

function textModule(makeId, html, column = 'main') {
  return {
    id: `module-${makeId()}`,
    name: '',
    type: 'text',
    text: html,
    column,
    settings: {
      variant: 'paragraph',
      alignment: 'left',
      mobileHidden: 'false',
      desktopHidden: 'false',
      verticalMargin: '0',
    },
  };
}

function bodySection(makeId, title, modules, layout = 'single') {
  return {
    id: `section-${makeId()}`,
    title,
    layout,
    locked: false,
    alignment: 'left',
    isPrivate: false,
    marginTop: '0',
    marginBottom: '20',
    widthMode: 'contained',
    widthPercent: '100',
    mobileHidden: 'false',
    desktopHidden: 'false',
    modules,
  };
}

/**
 * The page set.
 *
 * `requires` names an entry in the project's enabled_modules. A project without
 * the blog module gets no blog manager rather than a page of dead controls.
 */
const ADMIN_PAGE_BLUEPRINTS = Object.freeze([
  Object.freeze({
    slug: 'admin-login',
    name: 'Admin Login',
    // Deliberately NOT private: public-site-page-slugs.js lists admin-login as
    // the one admin-* slug that stays publicly reachable. It is the front door.
    isPrivate: false,
    chrome: 'public',
    buildBody: (makeId) => [
      bodySection(makeId, 'Admin Sign In', [
        {
          id: `module-${makeId()}`,
          name: '',
          type: 'admin-login',
          column: 'main',
          settings: {
            formTitle: 'Admin Sign In',
            buttonText: 'Sign In',
            successRedirect: '/admin-dashboard',
            showForgotPassword: 'true',
            mobileHidden: 'false',
            desktopHidden: 'false',
            verticalMargin: '0',
          },
        },
      ]),
    ],
  }),

  Object.freeze({
    slug: 'admin-dashboard',
    name: 'Admin Dashboard',
    isPrivate: true,
    chrome: 'admin',
    buildBody: (makeId) => [
      bodySection(makeId, 'Team', [
        {
          id: `module-${makeId()}`,
          name: '',
          type: 'admin-team-users',
          column: 'main',
          settings: {
            showTitle: 'true',
            tableTitle: 'Team Members',
            showAddButton: 'true',
            showEditButton: 'true',
            showDeleteButton: 'true',
            mobileHidden: 'false',
            desktopHidden: 'false',
            verticalMargin: '0',
          },
        },
      ]),
    ],
  }),

  Object.freeze({
    slug: 'admin-blog-manager',
    name: 'Admin: Blog Manager',
    isPrivate: true,
    chrome: 'admin',
    requires: 'blog',
    buildBody: (makeId) => [
      bodySection(
        makeId,
        'Blog Manager',
        [
          {
            id: `module-${makeId()}`,
            name: '',
            type: 'blog-post-create',
            column: 'left',
            settings: {
              formTitle: 'Create New Post',
              showFormTitle: 'true',
              submitLabel: 'Publish Post',
              draftLabel: 'Save as Draft',
              defaultStatus: 'draft',
              allowStatusChange: 'true',
              showSlug: 'true',
              showTags: 'true',
              showExcerpt: 'true',
              showCategories: 'true',
              showFeaturedImage: 'true',
              showSeoFields: 'false',
              showAuthorField: 'true',
              successMessage: 'Post created successfully.',
              redirectAfterCreate: '',
              mobileHidden: 'false',
              desktopHidden: 'false',
              verticalMargin: '0',
            },
          },
          {
            id: `module-${makeId()}`,
            name: '',
            type: 'blog-post-manager',
            column: 'right',
            settings: {
              showDate: 'true',
              showStatus: 'true',
              showDelete: 'true',
              editPageUrl: '',
              mobileHidden: 'false',
              desktopHidden: 'false',
              verticalMargin: '0',
            },
          },
          {
            id: `module-${makeId()}`,
            name: '',
            type: 'blog-category-manager',
            column: 'right',
            settings: {
              showColor: 'true',
              showDelete: 'true',
              showDescription: 'true',
              showSortOrder: 'false',
              mobileHidden: 'false',
              desktopHidden: 'false',
              verticalMargin: '0',
            },
          },
        ],
        'two-column'
      ),
    ],
  }),

  Object.freeze({
    slug: 'admin-event-manager',
    name: 'Admin: Event Manager',
    isPrivate: true,
    chrome: 'admin',
    requires: 'events',
    buildBody: (makeId) => [
      bodySection(makeId, 'Events', [
        {
          id: `module-${makeId()}`,
          name: 'Events',
          type: 'event-manager',
          column: 'main',
          settings: {
            showStatus: 'true',
            showDate: 'true',
            showLocation: 'true',
            showDelete: 'true',
            viewPageUrl: '',
            mobileHidden: 'false',
            desktopHidden: 'false',
            verticalMargin: '0',
          },
        },
      ]),
    ],
  }),

  Object.freeze({
    slug: 'admin-contact-manager',
    name: 'Admin: Contact Manager',
    isPrivate: true,
    chrome: 'admin',
    requires: 'crm',
    buildBody: (makeId) => [
      bodySection(makeId, 'Contacts', [
        {
          id: `module-${makeId()}`,
          name: 'Contacts',
          type: 'crm-contacts-table',
          column: 'main',
          settings: {
            showTitle: 'true',
            tableTitle: 'Contacts',
            showSearch: 'true',
            crmConfigId: '',
            rowsPerPage: '20',
            showAddButton: 'true',
            addButtonLabel: 'Add Contact',
            showEditButton: 'true',
            showViewButton: 'true',
            showDeleteButton: 'true',
            mobileHidden: 'false',
            desktopHidden: 'false',
            verticalMargin: '0',
          },
        },
      ]),
    ],
  }),

  // The booking calendar's admin screen (SC-910). It needs the CRM, not a
  // module of its own: every booking files its visitor as a CRM contact, and
  // each row links to that contact on the Contact Manager page.
  Object.freeze({
    slug: 'admin-booking-manager',
    name: 'Admin: Booking Manager',
    isPrivate: true,
    chrome: 'admin',
    requires: 'crm',
    buildBody: (makeId) => [
      bodySection(makeId, 'Bookings', [
        {
          id: `module-${makeId()}`,
          name: 'Booking Manager',
          type: 'admin-booking-manager',
          column: 'main',
          settings: {
            showTitle: 'true',
            panelTitle: 'Booking Manager',
            contactsPageUrl: '/admin-contact-manager',
            mobileHidden: 'false',
            desktopHidden: 'false',
            verticalMargin: '0',
          },
        },
      ]),
    ],
  }),

  Object.freeze({
    slug: 'admin-settings',
    name: 'Admin: Settings',
    isPrivate: true,
    chrome: 'admin',
    buildBody: (makeId) => [
      bodySection(makeId, 'Site Settings', [
        {
          id: `module-${makeId()}`,
          name: 'Site Settings',
          type: 'admin-site-settings',
          column: 'main',
          settings: {
            showTitle: 'true',
            panelTitle: 'Site Settings',
            mobileHidden: 'false',
            desktopHidden: 'false',
            verticalMargin: '0',
          },
        },
      ]),
    ],
  }),

  Object.freeze({
    slug: 'admin-support',
    name: 'Admin: Support',
    isPrivate: true,
    chrome: 'admin',
    buildBody: (makeId) => [
      bodySection(makeId, 'Support', [
        textModule(
          makeId,
          '<h2>Support</h2><p>Send a question or report a problem. We reply by email.</p>'
        ),
        {
          id: `module-${makeId()}`,
          name: '',
          type: 'admin-support-form',
          column: 'main',
          settings: {
            formTitle: 'Request Support',
            showTitle: 'true',
            buttonText: 'Send Request',
            defaultPriority: 'normal',
            showScreenshot: 'true',
            mobileHidden: 'false',
            desktopHidden: 'false',
            verticalMargin: '0',
          },
        },
      ]),
    ],
  }),
]);

/** Every module type this scaffold can emit — the list the registration test walks. */
function scaffoldModuleTypes() {
  const types = new Set(['text']);
  const makeId = (() => {
    let n = 0;
    return () => `probe-${++n}`;
  })();
  for (const blueprint of ADMIN_PAGE_BLUEPRINTS) {
    for (const section of blueprint.buildBody(makeId)) {
      for (const module of section.modules || []) types.add(module.type);
    }
  }
  return [...types];
}

/* ---------------------------------------------------------------- planning */

function isModuleEnabled(enabledModules, key) {
  if (!key) return true;
  if (!enabledModules || typeof enabledModules !== 'object') return false;
  return enabledModules[key] === true;
}

/**
 * Decide what to create, without touching anything.
 *
 * Pure, so the decisions are testable without a database: which pages are
 * missing, which already exist, and which are skipped because the project does
 * not have that module switched on.
 */
function planAdminPages({ existingPages, enabledModules, only } = {}) {
  const existing = new Set(
    (existingPages || []).map((page) => safeText(page?.slug).toLowerCase()).filter(Boolean)
  );
  const wanted = Array.isArray(only) && only.length
    ? new Set(only.map((slug) => safeText(slug).toLowerCase()))
    : null;

  const create = [];
  const skip = [];
  for (const blueprint of ADMIN_PAGE_BLUEPRINTS) {
    if (wanted && !wanted.has(blueprint.slug)) {
      skip.push({ slug: blueprint.slug, reason: 'not requested' });
      continue;
    }
    if (existing.has(blueprint.slug)) {
      skip.push({ slug: blueprint.slug, reason: 'page already exists' });
      continue;
    }
    if (blueprint.requires && !isModuleEnabled(enabledModules, blueprint.requires)) {
      skip.push({ slug: blueprint.slug, reason: `${blueprint.requires} module not enabled for this project` });
      continue;
    }
    create.push(blueprint);
  }
  return { create, skip };
}

/**
 * Put a blueprint's body inside the project's chrome.
 *
 * For private pages the menu-bearing frame reference is re-pointed at the Admin
 * Header master, so the page wears the admin menu while keeping the contact
 * strip, footer and copyright the rest of the site uses.
 */
function buildAdminPageSections({
  blueprint,
  frameSections,
  savedSections,
  adminHeaderSectionId,
  menuFrameSectionId,
  makeId = defaultMakeId,
} = {}) {
  const body = blueprint.buildBody(makeId);

  let frame = Array.isArray(frameSections) ? frameSections : [];
  if (blueprint.chrome === 'admin' && adminHeaderSectionId && menuFrameSectionId) {
    frame = frame.map((section) =>
      isFrameSection(section) && String(section.savedSectionId) === String(menuFrameSectionId)
        ? { ...section, savedSectionId: adminHeaderSectionId, title: ADMIN_HEADER_SECTION_NAME }
        : section
    );
  }

  const result = applyTemplateFrame(body, frame, {
    savedSections: savedSections || [],
    makeId: () => `section-${makeId()}`,
  });
  return result.sections;
}

/**
 * The project's frame: the page template most of its pages already use.
 *
 * Returns { frameSections, pageTemplateId, templateName } or nulls when the
 * project has no template with a frame — reported, never silently treated as
 * "no header wanted".
 */
function pickProjectFrame({ pageTemplates, existingPages } = {}) {
  const templates = Array.isArray(pageTemplates) ? pageTemplates : [];
  if (!templates.length) return { frameSections: [], pageTemplateId: '', templateName: '' };

  const tally = new Map();
  for (const page of existingPages || []) {
    const id = safeText(page?.pageTemplateId);
    if (id) tally.set(id, (tally.get(id) || 0) + 1);
  }

  const withFrame = templates.filter((template) =>
    (template?.layoutSections || []).some((section) => isFrameSection(section))
  );
  if (!withFrame.length) return { frameSections: [], pageTemplateId: '', templateName: '' };

  withFrame.sort((a, b) => (tally.get(String(b.id)) || 0) - (tally.get(String(a.id)) || 0));
  const chosen = withFrame[0];
  return {
    frameSections: chosen.layoutSections || [],
    pageTemplateId: String(chosen.id || ''),
    templateName: safeText(chosen.name),
  };
}

/** The theme most of the project's pages use, so admin pages match the site. */
function pickProjectThemeId(existingPages) {
  const tally = new Map();
  for (const page of existingPages || []) {
    const id = safeText(page?.themeId);
    if (id) tally.set(id, (tally.get(id) || 0) + 1);
  }
  let best = '';
  let bestCount = 0;
  for (const [id, count] of tally) {
    if (count > bestCount) {
      best = id;
      bestCount = count;
    }
  }
  return best;
}

/* ----------------------------------------------- bringing a menu up to date */

/**
 * `/admin-x`, `/admin-x/`, `admin-x` and `Admin-X` are the same page — and so is
 * `page:<id>|/anything`, the shape the Builder's page picker stores since
 * 2026-11-03 (CLAUDE.md landmine 19). A reference is resolved by its page id
 * against `slugById` (the page's CURRENT address), falling back to the address
 * written after the "|" only when the page is not in the map.
 */
function normalizeHref(href, slugById = null) {
  let text = safeText(href);
  const link = parsePageLink(text);
  if (link) {
    const current = slugById instanceof Map ? slugById.get(String(link.pageId)) : '';
    text = safeText(current) || link.fallback;
  }
  return safeText(text).replace(/[#?].*$/, '').replace(/^\/+|\/+$/g, '').toLowerCase();
}

const ADMIN_MENU_HREFS = new Set(ADMIN_MENU_ITEMS.map((item) => item.href));

/** page id -> current slug, for resolving menu links stored by reference. */
function slugMapOf(pages) {
  const map = new Map();
  for (const page of pages || []) {
    if (page?.id !== null && page?.id !== undefined && page.id !== '' && safeText(page.slug)) {
      map.set(String(page.id), safeText(page.slug).toLowerCase());
    }
  }
  return map;
}

/**
 * Find the admin menu inside an Admin Header section.
 *
 * A navigation module counts as the admin menu only when its items parse and at
 * least one of them points at a known admin page. A header whose menu we cannot
 * recognise is COULD NOT CHECK, never "up to date".
 */
function readAdminMenu(section, slugById = null) {
  const modules = Array.isArray(section?.modules) ? section.modules : [];
  for (let index = 0; index < modules.length; index += 1) {
    const module = modules[index];
    if (module?.type !== 'navigation') continue;
    const raw = module?.settings?.navItems;
    let items = null;
    if (Array.isArray(raw)) items = raw;
    else if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) items = parsed;
      } catch {
        items = null;
      }
    }
    if (!items) continue;
    if (items.some((item) => ADMIN_MENU_HREFS.has(normalizeHref(item?.href, slugById)))) {
      return { moduleIndex: index, items, wasString: typeof raw === 'string' };
    }
  }
  return null;
}

/**
 * Work out which menu items an Admin Header is missing. Pure.
 *
 * ADD ONLY. Items already in the menu — including renamed labels, hand-added
 * extras and their order — are never touched; an item is "already there" when
 * its href matches, whatever its label says. A new item goes straight after the
 * nearest item that precedes it in ADMIN_MENU_ITEMS and is already in the menu
 * (or before the nearest following one, or last), so it lands where a freshly
 * built menu would put it without moving anything else.
 *
 * A client who deliberately deleted an item will see it come back; the menu has
 * no record of a removal. That is the price of not guessing.
 *
 * @returns {{ status: 'ok'|'could-not-check', reason?: string,
 *             additions: Array<{label:string, href:string}>, nextSection: object|null }}
 */
function planAdminMenuAdditions({ section, wantedSlugs, pages } = {}) {
  const wanted = new Set((wantedSlugs || []).map((slug) => normalizeHref(slug)));
  const slugById = slugMapOf(pages);
  const idBySlug = new Map([...slugById.entries()].map(([id, slug]) => [slug, id]));
  const keyOf = (item) => normalizeHref(item?.href, slugById);
  const menu = readAdminMenu(section, slugById);
  if (!menu) {
    return {
      status: 'could-not-check',
      reason: 'the Admin Header has no navigation module whose items include an admin page, so there is no admin menu to add to',
      additions: [],
      nextSection: null,
    };
  }

  const items = menu.items.slice();
  const present = () => new Set(items.map(keyOf));
  // Match the way the menu already writes its addresses ("/admin-x" vs "admin-x").
  const usesSlash = items.some(
    (item) => ADMIN_MENU_HREFS.has(keyOf(item)) && safeText(item?.href).startsWith('/')
  );
  const usedIds = new Set(items.map((item) => safeText(item?.id)));
  const additions = [];

  ADMIN_MENU_ITEMS.forEach((entry, position) => {
    if (!wanted.has(entry.href) || present().has(entry.href)) return;

    const at = (slug) => items.findIndex((item) => keyOf(item) === slug);
    // Straight after the nearest PRECEDING known item; failing that, straight
    // before the nearest FOLLOWING one (a missing first item goes first, not
    // last); failing that, last.
    let insertAt = items.length;
    let placed = false;
    for (let before = position - 1; before >= 0 && !placed; before -= 1) {
      const found = at(ADMIN_MENU_ITEMS[before].href);
      if (found !== -1) {
        insertAt = found + 1;
        placed = true;
      }
    }
    for (let after = position + 1; after < ADMIN_MENU_ITEMS.length && !placed; after += 1) {
      const next = at(ADMIN_MENU_ITEMS[after].href);
      if (next !== -1) {
        insertAt = next;
        placed = true;
      }
    }

    let id = `nav-admin-${position + 1}-${entry.href}`;
    while (usedIds.has(id)) id += '-x';
    usedIds.add(id);
    // By reference when the page's id is known (landmine 19): a rename of the
    // page then cannot strand the link.
    const pageId = idBySlug.get(entry.href);
    const written = usesSlash ? `/${entry.href}` : entry.href;
    items.splice(insertAt, 0, { id, label: entry.label, href: pageId ? makePageLink(pageId, `/${entry.href}`) : written });
    additions.push({ label: entry.label, href: entry.href });
  });

  if (!additions.length) return { status: 'ok', additions, nextSection: null };

  const modules = section.modules.map((module, index) =>
    index === menu.moduleIndex
      ? {
          ...module,
          settings: {
            ...(module.settings || {}),
            navItems: menu.wasString ? JSON.stringify(items) : items,
          },
        }
      : module
  );
  return { status: 'ok', additions, nextSection: { ...section, modules } };
}

function pageSectionList(page) {
  return Array.isArray(page?.layoutSections)
    ? page.layoutSections
    : Array.isArray(page?.layoutSections?.sections)
      ? page.layoutSections.sections
      : [];
}

/**
 * Find the project's EXISTING admin header master.
 *
 * What the existing admin pages actually WEAR decides, not the name: a
 * project's header may be called anything ("2c - Admin Header" on Delray), and
 * a section named "Admin Header" that no old page wears is an unused copy —
 * updating it would report "added" while the real menu never got the link.
 * Only when no admin page wears any menu-bearing section does the name decide
 * (a header this tool built for a project with no admin pages yet).
 *
 * Anything that makes the answer unsafe comes back as `conflict`, a sentence
 * for the caller to report as COULD NOT CHECK — never as "up to date":
 *  - the named header is not the one the admin pages wear (both are named);
 *  - the admin pages wear a menu this tool cannot read (and a named header
 *    exists beside it, or no recognised one does);
 *  - some admin pages wear the recognised header while others wear a
 *    different menu-bearing section (a second run after a first that built a
 *    new header only for the pages it created).
 *
 * `unrecognised` names menu-bearing sections the admin pages wear that the tool
 * cannot update.
 *
 * @returns {{ header: object|null, how: 'named'|'worn'|null, unrecognised: Array<{id:string,name:string}>, hasAdminPages: boolean, conflict: string|null }}
 */
function findExistingAdminHeader(savedSections, existingPages) {
  const sections = Array.isArray(savedSections) ? savedSections : [];
  const slugById = slugMapOf(existingPages);
  const adminPages = (existingPages || []).filter((page) => ADMIN_MENU_HREFS.has(safeText(page?.slug).toLowerCase()));
  const hasAdminPages = adminPages.length > 0;
  const named = sections.find(
    (section) => safeText(section?.name).toLowerCase() === ADMIN_HEADER_SECTION_NAME.toLowerCase()
  ) || null;
  const label = (section) => `"${safeText(section?.name) || '(unnamed)'}" (${section?.id})`;

  const wornBy = new Map(); // saved section id -> admin pages wearing it
  for (const page of adminPages) {
    for (const id of new Set(pageSectionList(page).map((section) => String(section?.savedSectionId || '')).filter(Boolean))) {
      if (!wornBy.has(id)) wornBy.set(id, []);
      wornBy.get(id).push(page);
    }
  }
  const recognised = [];
  const unrecognised = [];
  for (const [id, pages] of [...wornBy.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const candidate = sections.find((section) => String(section?.id) === id);
    if (!candidate) continue;
    if (readAdminMenu(candidate.section, slugById)) recognised.push({ section: candidate, pages });
    else if ((Array.isArray(candidate.section?.modules) ? candidate.section.modules : []).some((m) => m?.type === 'navigation')) {
      unrecognised.push({ section: candidate, pages });
    }
  }
  const unrecognisedList = unrecognised.map((u) => ({ id: String(u.section.id), name: safeText(u.section.name) }));
  const result = (extra) => ({ header: null, how: null, unrecognised: unrecognisedList, hasAdminPages, conflict: null, ...extra });

  if (recognised.length > 1) {
    return result({ conflict: `the admin pages wear more than one admin menu (${recognised.map((r) => label(r.section)).join(', ')}); updating one would leave the others behind` });
  }
  if (recognised.length === 1) {
    const worn = recognised[0];
    if (named && String(named.id) !== String(worn.section.id)) {
      return result({ conflict: `the section named "${ADMIN_HEADER_SECTION_NAME}" (${named.id}) is not the one the admin pages wear (${label(worn.section)}); updating either would leave the other without the link` });
    }
    const wearers = new Set(worn.pages.map((page) => String(page.id)));
    const stranded = unrecognised.filter((u) => u.pages.some((page) => !wearers.has(String(page.id))));
    if (stranded.length) {
      const count = new Set(stranded.flatMap((u) => u.pages.filter((p) => !wearers.has(String(p.id))).map((p) => String(p.id)))).size;
      return result({ conflict: `${count} admin page(s) wear ${stranded.map((u) => label(u.section)).join(', ')} instead of ${label(worn.section)}, which has no admin menu this tool recognises, so those pages would not get the link` });
    }
    return result({ header: worn.section, how: 'worn' });
  }
  if (unrecognised.length) {
    if (named) {
      return result({ conflict: `the admin pages wear ${unrecognisedList.map((u) => `"${u.name}" (${u.id})`).join(', ')}, which has no admin menu this tool recognises, and a separate section named "${ADMIN_HEADER_SECTION_NAME}" (${named.id}) exists that they do not wear` });
    }
    return result({});
  }
  if (named) return result({ header: named, how: 'named' });
  return result({});
}

/** Pages whose sections link to this saved section — the ones saving it rewrites. */
function pagesLinkedToSavedSection(pages, savedSectionId) {
  const id = String(savedSectionId);
  return (pages || [])
    .filter((page) => pageSectionList(page).some((section) => section && String(section.savedSectionId || '') === id))
    .map((page) => ({ id: page.id, slug: safeText(page.slug), name: safeText(page.name) }));
}

/* ---------------------------------------------------------------------- IO */

/**
 * Create a project's admin back-end.
 *
 * `dryRun: true` reports exactly what it would do and writes nothing — that is
 * the default, so a mistaken call cannot create pages.
 *
 * The report names every page created, every page skipped and why, and anything
 * it could not check. A scaffold that quietly did half its job would look
 * identical to one that succeeded (docs/DOCTRINE.md §3.11).
 */
async function scaffoldProjectAdminArea(options = {}, scope = null) {
  const projectId = safeText(options.projectId || scope?.projectId);
  if (!projectId) throw new Error('projectId is required');

  const dryRun = options.dryRun !== false;
  const makeId = options.makeId || defaultMakeId;
  const effectiveScope = scope || { projectId, userId: safeText(options.ownerUserId) };

  const report = {
    projectId,
    dryRun,
    created: [],
    skipped: [],
    notes: [],
    adminHeader: null,
  };

  // limit FIRST, scope SECOND — listPages(scope) reads the scope as a limit and
  // returns every project's pages (CLAUDE.md landmine 12).
  const existingPages = must(await listPages(2000, effectiveScope), 'listPages');
  const savedSections = must(await listSavedSections(500, effectiveScope), 'listSavedSections');
  const pageTemplates = must(await listPageTemplates(200, effectiveScope), 'listPageTemplates');

  const { create, skip } = planAdminPages({
    existingPages,
    enabledModules: options.enabledModules,
    only: options.only,
  });
  report.skipped = skip;

  const { frameSections, pageTemplateId, templateName } = pickProjectFrame({
    pageTemplates,
    existingPages,
  });
  const themeId = safeText(options.themeId) || pickProjectThemeId(existingPages);

  if (!frameSections.length) {
    report.notes.push(
      'This project has no page template carrying a header/footer frame, so the admin pages are being built with no chrome. Apply the site template to them in the Builder afterwards.'
    );
  } else {
    report.notes.push(`Chrome comes from page template "${templateName}" (id ${pageTemplateId}).`);
  }

  // The Admin Header master: created once per project, reused on every re-run.
  let adminHeaderSectionId = '';
  let menuFrameSectionId = '';
  const wantsAdminChrome = create.some((blueprint) => blueprint.chrome === 'admin');

  if (wantsAdminChrome && frameSections.length) {
    const menuFrame = findMenuFrameSection(frameSections, savedSections);
    if (!menuFrame) {
      report.notes.push(
        'COULD NOT CHECK: no frame section carries a navigation module, so the admin pages wear the public header and have no admin menu.'
      );
    } else {
      menuFrameSectionId = String(menuFrame.savedSectionId);
      const menuItems = adminMenuFor([
        ...existingPages.map((page) => safeText(page?.slug).toLowerCase()),
        ...create.map((blueprint) => blueprint.slug),
      ]);

      const found = findExistingAdminHeader(savedSections, existingPages);
      const existingAdminHeader = found.header;
      if (found.conflict) {
        // Building or choosing a header here would split the admin area across two menus.
        report.notes.push(`COULD NOT CHECK: ${found.conflict}, so no Admin Header was built or chosen.`);
      } else if (existingAdminHeader) {
        adminHeaderSectionId = String(existingAdminHeader.id);
        report.adminHeader = { id: adminHeaderSectionId, created: false, name: safeText(existingAdminHeader.name), foundBy: found.how };
      } else if (found.unrecognised.length) {
        // The existing admin pages wear a header this tool cannot update. Building
        // a second one would split the admin area across two menus.
        report.notes.push(
          `COULD NOT CHECK: the existing admin pages wear ${found.unrecognised.map((u) => `"${u.name}" (${u.id})`).join(', ')}, which has no admin menu this tool recognises, so no second Admin Header was built.`
        );
      } else {
        const source = savedSections.find((s) => String(s.id) === menuFrameSectionId);
        const adminHeaderSection = buildAdminHeaderSection(source?.section, { makeId, menuItems });
        if (!adminHeaderSection) {
          report.notes.push(
            `COULD NOT CHECK: saved section ${menuFrameSectionId} has no navigation module to build an Admin Header from.`
          );
        } else if (dryRun) {
          // Register the would-be master under a provisional id so the dry run
          // resolves the same frame the real run will, rather than reporting the
          // public header and surprising everyone on --apply.
          adminHeaderSectionId = `saved_section_dry_run_${ADMIN_HEADER_SECTION_NAME.toLowerCase().replace(/\s+/g, '_')}`;
          savedSections.push({
            id: adminHeaderSectionId,
            name: ADMIN_HEADER_SECTION_NAME,
            section: adminHeaderSection,
          });
          report.adminHeader = {
            id: adminHeaderSectionId,
            created: true,
            builtFrom: safeText(source?.name),
            menuItems: menuItems.map((item) => item.label),
            droppedTypes: adminHeaderDroppedTypes(source?.section),
          };
        } else {
          const saved = must(
            await createSavedSection(
              { name: ADMIN_HEADER_SECTION_NAME, section: adminHeaderSection, isPrivate: true },
              effectiveScope
            ),
            'createSavedSection(Admin Header)'
          );
          adminHeaderSectionId = String(saved?.id || '');
          report.adminHeader = {
            id: adminHeaderSectionId,
            created: true,
            builtFrom: safeText(source?.name),
            menuItems: menuItems.map((item) => item.label),
            droppedTypes: adminHeaderDroppedTypes(source?.section),
          };
          savedSections.push(saved);
        }
      }
    }
  }

  for (const blueprint of create) {
    const sections = buildAdminPageSections({
      blueprint,
      frameSections,
      savedSections,
      adminHeaderSectionId,
      menuFrameSectionId,
      makeId,
    });

    const entry = {
      slug: blueprint.slug,
      name: blueprint.name,
      isPrivate: blueprint.isPrivate,
      chrome: blueprint.chrome,
      sectionCount: sections.length,
      moduleTypes: sections.flatMap((s) => (s.modules || []).map((m) => m.type)),
    };

    if (dryRun) {
      report.created.push({ ...entry, id: null });
      continue;
    }

    const page = must(
      await createPage(
        {
          name: blueprint.name,
          slug: blueprint.slug,
          templateKind: 'modular',
          // The ARRAY of sections, not { sections: [...] } — the wrong shape does
          // not throw, it writes an empty page (CLAUDE.md landmine 13).
          layoutSections: sections,
          isPrivate: blueprint.isPrivate,
          isPublished: true,
          themeId,
          pageTemplateId,
        },
        effectiveScope
      ),
      `createPage(${blueprint.slug})`
    );
    report.created.push({ ...entry, id: page?.id ?? null });
  }

  // A failure here comes AFTER pages were created and possibly after the master
  // was saved. Throwing would lose the report — the only undo note — so the
  // failure is recorded in it instead, and the caller writes the record and
  // exits non-zero.
  try {
    report.menu = await bringAdminMenuUpToDate({
      report,
      existingPages,
      savedSections,
      create,
      only: options.only,
      dryRun,
      scope: effectiveScope,
      deps: options.deps || {},
      adminHeaderSectionId,
    });
  } catch (error) {
    report.menu = {
      status: 'failed',
      reason: safeText(error?.message) || 'the menu step failed',
      additions: [],
      affectedPages: [],
      applied: false,
      ...(error?.menuRecord || {}),
    };
  }

  return report;
}

/**
 * Append the menu links an existing Admin Header is missing.
 *
 * The one place the scaffold saves a saved-section master. Reported before it
 * is written (every page the save rewrites is named), and read back after.
 * Returns { status, reason?, savedSectionId?, additions, affectedPages, applied }
 * where status is 'up-to-date', 'would-add', 'added', 'not-applicable' or
 * 'could-not-check'. Anything it cannot tell is could-not-check, never a pass.
 */
async function bringAdminMenuUpToDate({ report, existingPages, savedSections, create, only, dryRun, scope, deps, adminHeaderSectionId }) {
  const wantedOnly = Array.isArray(only) && only.length
    ? new Set(only.map((slug) => safeText(slug).toLowerCase()))
    : null;
  const willExist = new Set([
    ...existingPages.map((page) => safeText(page?.slug).toLowerCase()),
    ...create.map((blueprint) => blueprint.slug),
  ]);
  const wantedSlugs = ADMIN_MENU_ITEMS.map((item) => item.href).filter(
    (slug) => willExist.has(slug) && (!wantedOnly || wantedOnly.has(slug))
  );
  const base = { additions: [], affectedPages: [], applied: false };

  // Pages created in this run are known by id by now (an apply run); the map
  // lets a menu link stored as page:<id>|/slug be recognised, and new links be
  // written by reference.
  const knownPages = [
    ...existingPages,
    ...((report.created || []).map((entry) => ({ id: entry.id, slug: entry.slug }))),
  ];
  const found = findExistingAdminHeader(savedSections, existingPages);
  // A header built in this very run already carries every link — but only the
  // pages made in this run wear it. Admin pages that already existed carry their
  // own menu, which this run has not touched.
  if (report.adminHeader?.created) {
    if (found.hasAdminPages) {
      return { ...base, status: 'could-not-check', reason: 'an Admin Header was built for the new pages, but admin pages that already existed do not wear it and their menu was not checked' };
    }
    return { ...base, status: 'not-applicable', reason: 'the Admin Header was just built with the full menu' };
  }
  if (!wantedSlugs.length) return { ...base, status: 'not-applicable', reason: 'no admin menu pages are in scope' };

  if (found.conflict) return { ...base, status: 'could-not-check', reason: found.conflict };
  const header = found.header;
  if (!header) {
    if (found.unrecognised.length) {
      return { ...base, status: 'could-not-check', reason: `the existing admin pages wear ${found.unrecognised.map((u) => `"${u.name}" (${u.id})`).join(', ')}, which has no admin menu this tool recognises` };
    }
    return { ...base, status: 'could-not-check', reason: 'this project has no Admin Header (by name or worn by its admin pages), so there is no admin menu to bring up to date' };
  }

  const plan = planAdminMenuAdditions({ section: header.section, wantedSlugs, pages: knownPages });
  const savedSectionId = String(header.id);
  if (plan.status === 'could-not-check') return { ...base, savedSectionId, status: 'could-not-check', reason: plan.reason };
  if (!plan.additions.length) return { ...base, savedSectionId, status: 'up-to-date' };

  const affectedPages = pagesLinkedToSavedSection(existingPages, savedSectionId);
  // Pages this run creates wear the same header and are rewritten by the push too.
  if (String(adminHeaderSectionId || '') === savedSectionId) {
    for (const blueprint of create) {
      if (blueprint.chrome === 'admin') {
        affectedPages.push({ id: null, slug: blueprint.slug, name: blueprint.name, createdThisRun: true });
      }
    }
  }
  // The menu as it is now, kept in the run record so a wrong run can be undone by hand.
  const menuBefore = readAdminMenu(header.section, slugMapOf(knownPages))?.items || [];
  const result = { ...base, savedSectionId, additions: plan.additions, affectedPages, menuBefore, status: 'would-add' };
  if (dryRun) return result;

  try {
    const store = require('./builderSavedSectionsStore');
    const update = deps.updateSavedSection || store.updateSavedSection;
    const read = deps.getSavedSection || store.getSavedSection;
    const propagate = deps.propagateCanonicalSection || require('./canonicalPropagation').propagateCanonicalSection;

    // name and isPrivate are passed back explicitly: the store writes an omitted
    // name as blank.
    const saved = must(
      await update(
        savedSectionId,
        { name: header.name, section: plan.nextSection, isPrivate: header.isPrivate === true },
        scope,
        // Read just above, so it carries the date it read; a header that
        // changed since is refused rather than overwritten.
        header.updatedAt ? { expectedUpdatedAt: header.updatedAt } : { unread: true }
      ),
      'updateSavedSection(Admin Header)'
    );
    const tally = await propagate(savedSectionId, saved?.section || plan.nextSection, scope, {
      previousSection: header.section,
    });
    if (!tally || tally.ok !== true) {
      throw new Error(
        `Admin Header saved, but pushing it to the pages that wear it did not finish (${tally?.failed ?? '?'} failed). Run again to retry; nothing was removed.`
      );
    }

    // Read it back: a success line over a write that did not land is the failure.
    const back = must(await read(savedSectionId, scope), 'getSavedSection(Admin Header read-back)');
    const check = planAdminMenuAdditions({ section: back?.section, wantedSlugs: plan.additions.map((a) => a.href), pages: knownPages });
    if (check.status !== 'ok' || check.additions.length) {
      throw new Error(
        `Admin Header read-back is missing: ${check.additions.map((a) => a.label).join(', ') || check.reason}`
      );
    }
    return { ...result, status: 'added', applied: true, propagation: { updated: tally.updated, skipped: tally.skipped?.length || 0, skippedPages: (tally.skipped || []).map((page) => ({ id: page?.pageId ?? null, name: safeText(page?.name) })) } };
  } catch (error) {
    // The master may already be saved. Hand the caller what it needs to write the
    // undo record before it exits non-zero.
    error.menuRecord = { savedSectionId, additions: plan.additions, affectedPages, menuBefore };
    throw error;
  }
}

module.exports = {
  ADMIN_MENU_ITEMS,
  ADMIN_HEADER_SECTION_NAME,
  ADMIN_PAGE_BLUEPRINTS,
  ADMIN_HEADER_KEEP_TYPES,
  adminMenuFor,
  scaffoldModuleTypes,
  buildAdminHeaderSection,
  adminHeaderDroppedTypes,
  findMenuFrameSection,
  planAdminPages,
  buildAdminPageSections,
  pickProjectFrame,
  pickProjectThemeId,
  planAdminMenuAdditions,
  findExistingAdminHeader,
  pagesLinkedToSavedSection,
  bringAdminMenuUpToDate,
  scaffoldProjectAdminArea,
};
